"""The Compose-network side of the WARP sidecar.

WARP's proxy mode only offers SOCKS5 on loopback. sousvide wants an HTTP proxy with CONNECT, so this
process listens on the container's network and relays each CONNECT through that SOCKS5 port. It also
serves the control endpoint on a second port:

    GET  /healthz  200 when traffic through WARP reports warp=on, else 503
    POST /rotate   runs rotate.sh; 200 with the new address, else 500

Neither port is published by compose.warp.yaml: only services on the Compose network reach them.
"""

import asyncio
import ipaddress
import os
import signal
import socket
import struct

LISTEN = os.environ.get("WARP_LISTEN", "0.0.0.0")
PROXY_PORT = int(os.environ.get("WARP_PROXY_PORT", "1080"))
CONTROL_PORT = int(os.environ.get("WARP_CONTROL_PORT", "1081"))
SOCKS = ("127.0.0.1", int(os.environ.get("WARP_SOCKS_PORT", "40000")))
SCRIPTS = os.environ.get("WARP_SCRIPTS", "/usr/local/lib/warp")

# sousvide only tunnels HTTPS, and a proxy that reaches any port is a bigger door than it needs.
TUNNEL_PORT = 443
# sousvide gives up on a rotation after 45 seconds.
ROTATE_TIMEOUT = 43
HEALTH_TIMEOUT = 8


async def read_request(reader):
    """The request line's method and target, with the headers read and dropped."""
    head = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), 10)
    method, target, *_ = head.split(b"\r\n", 1)[0].decode("latin-1").split(" ")
    return method, target


async def respond(writer, status, reason, body=""):
    data = body.encode()
    writer.write(
        f"HTTP/1.1 {status} {reason}\r\nContent-Type: text/plain; charset=utf-8\r\n"
        f"Content-Length: {len(data)}\r\nConnection: close\r\n\r\n".encode() + data
    )
    await writer.drain()


async def ipv4_address(host, port):
    """host as an IPv4 address, resolved here when it is a name.

    Media URLs are bound to the address that asked for them, and WARP has an IPv4 and an IPv6 exit.
    Handing WARP an IPv4 destination keeps every tunnel on the IPv4 exit, as sousvide pins IPv4 when
    it connects directly.
    """
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        infos = await asyncio.get_running_loop().getaddrinfo(
            host, port, family=socket.AF_INET, type=socket.SOCK_STREAM
        )
        address = ipaddress.ip_address(infos[0][4][0])

    if address.version != 4:
        raise OSError("only IPv4 destinations are tunnelled")

    return address


async def open_socks(host, port):
    """A connection to host:port through WARP's SOCKS5 port, no authentication."""
    address = await ipv4_address(host, port)
    reader, writer = await asyncio.open_connection(*SOCKS)

    try:
        writer.write(b"\x05\x01\x00")
        if await reader.readexactly(2) != b"\x05\x00":
            raise OSError("WARP's proxy wants authentication")

        writer.write(b"\x05\x01\x00\x01" + address.packed + struct.pack(">H", port))
        version, status, _, kind = await reader.readexactly(4)
        if version != 5 or status != 0:
            raise OSError(f"WARP's proxy refused the connection (code {status})")

        # The reply carries the bound address, which is of no use here.
        skip = {1: 4, 4: 16}.get(kind)
        if kind == 3:
            skip = (await reader.readexactly(1))[0]
        if skip is None:
            raise OSError("unreadable SOCKS reply")
        await reader.readexactly(skip + 2)
    except BaseException:
        writer.close()
        raise

    return reader, writer


async def pump(source, sink):
    try:
        while data := await source.read(65536):
            sink.write(data)
            await sink.drain()
    except OSError:
        pass


async def handle_proxy(reader, writer):
    upstream = None

    try:
        try:
            method, target = await read_request(reader)
            host, _, port = target.rpartition(":")
            port = int(port)
        except (asyncio.TimeoutError, asyncio.IncompleteReadError, asyncio.LimitOverrunError, ValueError):
            await respond(writer, 400, "Bad Request")
            return

        if method != "CONNECT" or port != TUNNEL_PORT:
            await respond(writer, 405, "Method Not Allowed", "Only CONNECT to port 443\n")
            return

        try:
            upstream = await asyncio.wait_for(open_socks(host.strip("[]"), port), 20)
        except (OSError, asyncio.TimeoutError, asyncio.IncompleteReadError):
            await respond(writer, 502, "Bad Gateway")
            return

        writer.write(b"HTTP/1.1 200 Connection Established\r\n\r\n")
        await writer.drain()

        # Bytes the client sent behind its CONNECT are still in `reader` and reach the tunnel first.
        done, pending = await asyncio.wait(
            [
                asyncio.ensure_future(pump(reader, upstream[1])),
                asyncio.ensure_future(pump(upstream[0], writer)),
            ],
            return_when=asyncio.FIRST_COMPLETED,
        )
        for task in pending:
            task.cancel()
    finally:
        for stream in (upstream[1] if upstream else None, writer):
            if stream is not None:
                stream.close()


async def run_script(name, timeout):
    """Runs one of the scripts in its own process group; (exit code, stdout), or (None, '') on timeout."""
    process = await asyncio.create_subprocess_exec(
        os.path.join(SCRIPTS, name),
        stdout=asyncio.subprocess.PIPE,
        start_new_session=True,
    )

    try:
        stdout, _ = await asyncio.wait_for(process.communicate(), timeout)
    except asyncio.TimeoutError:
        os.killpg(process.pid, signal.SIGKILL)
        await process.wait()
        return None, ""

    return process.returncode, stdout.decode(errors="replace")


async def handle_control(reader, writer):
    try:
        try:
            method, target = await read_request(reader)
        except (asyncio.TimeoutError, asyncio.IncompleteReadError, asyncio.LimitOverrunError, ValueError):
            await respond(writer, 400, "Bad Request")
            return

        if (method, target) == ("GET", "/healthz"):
            code, _ = await run_script("status.sh", HEALTH_TIMEOUT)
            if code == 0:
                await respond(writer, 200, "OK", "ready\n")
            else:
                await respond(writer, 503, "Service Unavailable", "not ready\n")
        elif (method, target) == ("POST", "/rotate"):
            code, output = await run_script("rotate.sh", ROTATE_TIMEOUT)
            if code == 0:
                await respond(writer, 200, "OK", output)
            else:
                await respond(writer, 500, "Internal Server Error", "rotation failed\n")
        else:
            await respond(writer, 404, "Not Found", "not found\n")
    finally:
        writer.close()


async def main():
    proxy = await asyncio.start_server(handle_proxy, LISTEN, PROXY_PORT)
    control = await asyncio.start_server(handle_control, LISTEN, CONTROL_PORT)

    async with proxy, control:
        await asyncio.gather(proxy.serve_forever(), control.serve_forever())


if __name__ == "__main__":
    asyncio.run(main())
