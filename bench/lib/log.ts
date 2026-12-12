/* The harness's console output: progress on stdout, problems on stderr. */
import { stderr, stdout } from 'node:process'

export function log(line: string): void {
	stdout.write(`${line}\n`)
}

export function warn(line: string): void {
	stderr.write(`${line}\n`)
}
