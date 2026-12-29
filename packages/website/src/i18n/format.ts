export function format(message: string, values: Readonly<Record<string, string>> = {}): string {
	return message.replaceAll(
		/\{(?<name>\w+)\}/gu,
		(placeholder, name: string) => values[name] ?? placeholder,
	)
}
