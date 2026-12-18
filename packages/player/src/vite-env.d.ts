// The app's Vite build resolves a `?url` import to the asset's URL (Vite's client types declare it there).
declare module '*?url' {
	const url: string
	export default url
}
