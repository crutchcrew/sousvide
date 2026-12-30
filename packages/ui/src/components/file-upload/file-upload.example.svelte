<script lang="ts">
	import type { ComponentProps } from 'svelte'

	import FileUpload from './file-upload.svelte'

	type Props = Pick<
		ComponentProps<typeof FileUpload>,
		'multiple' | 'disabled' | 'title' | 'meta' | 'strings' | 'locale'
	> & {
		/** The line under the drop zone, with `{count}`. */
		status?: string
	}

	let {
		multiple = true,
		disabled = false,
		status = 'Files selected: {count}',
		...rest
	}: Props = $props()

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
	<p role="status" class="text-body text-muted-foreground">
		{status.replace('{count}', String(count))}
	</p>
</div>
