<script lang="ts">
	import Checkbox from './checkbox.svelte'
</script>

<div class="grid gap-stack sm:grid-cols-2">
	{#each [false, true] as disabled (disabled)}
		<div class="flex flex-col gap-stack-sm">
			<Checkbox {disabled}>Show captions</Checkbox>
			<Checkbox {disabled} checked>Autoplay next video</Checkbox>
			<Checkbox {disabled} indeterminate>Some videos selected</Checkbox>
		</div>
	{/each}
</div>
