declare module 'jsdom/lib/generated/idl/EventTarget.js' {
	const EventTargetIdl: { interfaceDescriptor: object }

	export default EventTargetIdl
}

declare module 'jsdom/lib/generated/idl/utils.js' {
	const idlUtils: {
		// oxlint-disable-next-line anti-slop/no-object-parameters -- jsdom's internal wrappers, implementations and descriptors are opaque objects.
		registerWrapper?: (wrapper: object, impl: object, descriptor: object) => void
		// oxlint-disable-next-line anti-slop/no-object-parameters -- jsdom owns the wrapper's shape; only the opaque implementation is needed here.
		implForWrapper: (wrapper: object) => object
	}

	export default idlUtils
}
