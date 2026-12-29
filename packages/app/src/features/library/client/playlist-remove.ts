import { announcePlaylistChange } from '#/lib/list-changes'

export function bindRemove(list: HTMLElement): void {
	list.addEventListener('click', (e) => {
		const btn = e.target instanceof Element ? e.target.closest('[data-remove-btn]') : null

		if (!btn) {
			return
		}

		const form = btn.closest<HTMLElement>('[data-remove-form]')

		if (!form) {
			return
		}

		const { playlistId, videoId } = form.dataset

		if (playlistId === undefined || playlistId === '' || videoId === undefined || videoId === '') {
			return
		}

		btn.setAttribute('disabled', '')

		// oxlint-disable-next-line eslint/no-void -- The click event cannot await the request; finally restores the button.
		void fetch(`/api/playlists/${playlistId}/videos/${videoId}`, { method: 'DELETE' })
			.then((res) => {
				if (res.ok) {
					form.closest('li[data-video-id]')?.remove()
					announcePlaylistChange(playlistId, videoId)
				}
			})
			.finally(() => {
				btn.removeAttribute('disabled')
			})
	})
}
