<script lang="ts">
	import type { ComponentProps } from 'svelte'

	import FileUpload from './file-upload.svelte'

	type Props = Pick<
		ComponentProps<typeof FileUpload>,
		'multiple' | 'disabled' | 'title' | 'meta' | 'strings' | 'locale'
	>

	let { multiple = true, disabled = false, ...rest }: Props = $props()

	let count = $state(0)
</script>

<div class="max-w-xl space-y-3">
	<FileUpload
		{multiple}
		{disabled}
		{...rest}
		accept=".json"
		maxSize={1_048_576}
		onselect={(files) => (count = files.length)}
	/>
	<p role="status" class="text-body text-muted-foreground">{count} files selected</p>
</div>
