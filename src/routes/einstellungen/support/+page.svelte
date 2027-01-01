<script lang="ts">
	import { invoke } from '@tauri-apps/api/core';
	import { onMount } from 'svelte';
	import SectionHead from '../SectionHead.svelte';
	import Select from '../../../common/Select.svelte';
	import TextInput from '../../../common/TextInput.svelte';
	import { savedAccount } from '$lib/cloud';
	import { isWeb, openExternal } from '$lib/platform';
	import { messageForUnknown } from '$lib/shared/errors';
	import { t, tp } from '$lib/i18n';
	import {
		SUPPORT_EMAIL,
		buildGithubIssueUrl,
		buildMailtoUrl,
		detectAppContext,
		sanitizeLogs,
		submitSupportReport,
		type SupportCategory,
		type SupportReportPayload
	} from '$lib/support';

	let category = $state<SupportCategory>('bug');
	let subject = $state('');
	let message = $state('');
	let replyEmail = $state('');
	let includeLogs = $state(false);
	let logsLoading = $state(false);
	let sanitizedLogs = $state('');
	let showLogPreview = $state(false);
	let submitting = $state(false);
	let errorMsg = $state('');
	let submittedId = $state<number | null>(null);

	const categoryOptions = $derived([
		{ value: 'bug', label: t('support.categoryBug') },
		{ value: 'complaint', label: t('support.categoryComplaint') },
		{ value: 'feature', label: t('support.categoryFeature') },
		{ value: 'question', label: t('support.categoryQuestion') }
	]);

	onMount(() => {
		const acct = savedAccount();
		if (acct?.email && !replyEmail) replyEmail = acct.email;
	});

	async function loadLogsIfNeeded() {
		if (!includeLogs || isWeb() || sanitizedLogs) return;
		logsLoading = true;
		try {
			const raw = await invoke<string[]>('read_log_tail', { maxLines: 150 });
			// read_log_tail returns newest first; reverse so sanitizeLogs preserves the newest entries.
			sanitizedLogs = sanitizeLogs(raw.slice().reverse());
		} catch {
			sanitizedLogs = '';
		} finally {
			logsLoading = false;
		}
	}

	function buildPayload(): SupportReportPayload {
		const ctx = detectAppContext();
		return {
			category,
			subject: subject.trim(),
			message: message.trim(),
			...(replyEmail.trim() ? { reply_email: replyEmail.trim() } : {}),
			...ctx,
			...(includeLogs && sanitizedLogs ? { logs: sanitizedLogs } : {})
		};
	}

	async function handleSubmit(e: SubmitEvent) {
		e.preventDefault();
		errorMsg = '';
		submittedId = null;

		if (!subject.trim()) {
			errorMsg = t('support.validationSubject');
			return;
		}
		if (!message.trim()) {
			errorMsg = t('support.validationMessage');
			return;
		}

		submitting = true;
		try {
			if (includeLogs && !isWeb() && !sanitizedLogs) {
				await loadLogsIfNeeded();
			}
			const res = await submitSupportReport(buildPayload());
			submittedId = res.id;
			subject = '';
			message = '';
			showLogPreview = false;
		} catch (err) {
			const code = messageForUnknown(err);
			errorMsg =
				code === 'too_many_requests'
					? t('support.errorRateLimit')
					: code === 'invalid_email'
						? t('support.validationEmail')
						: tp('support.errorSend', { error: code });
		} finally {
			submitting = false;
		}
	}

	async function openGithub() {
		if (includeLogs && !isWeb() && !sanitizedLogs) await loadLogsIfNeeded();
		await openExternal(buildGithubIssueUrl(buildPayload()));
	}

	async function openMail() {
		if (includeLogs && !isWeb() && !sanitizedLogs) await loadLogsIfNeeded();
		await openExternal(buildMailtoUrl(buildPayload()));
	}
</script>

<div class="space-y-4">
	<form onsubmit={handleSubmit} class="card space-y-5 p-5">
		<SectionHead
			eyebrow={t('support.eyebrow')}
			title={t('support.title')}
			desc={t('support.desc')}
		/>

		<div class="grid gap-4 sm:grid-cols-2">
			<Select
				bind:value={category}
				label={t('support.categoryLabel')}
				options={categoryOptions}
			/>
			<TextInput
				bind:value={replyEmail}
				type="email"
				label={t('support.emailLabel')}
				placeholder={t('support.emailPlaceholder')}
			/>
		</div>

		<TextInput
			bind:value={subject}
			label={t('support.subjectLabel')}
			placeholder={t('support.subjectPlaceholder')}
			maxlength={200}
		/>

		<div class="flex flex-col gap-1.5">
			<label for="support-message" class="label">{t('support.messageLabel')}</label>
			<textarea
				id="support-message"
				bind:value={message}
				rows="6"
				maxlength="10000"
				placeholder={t('support.messagePlaceholder')}
				class="input-base input-valid rounded-lg border-zinc-900/10 shadow-[0_1px_2px_rgb(24_24_27/0.04)] hover:border-zinc-900/20 focus:border-accent-500 dark:border-white/10 dark:bg-zinc-800/60 dark:hover:border-white/20 dark:focus:border-accent-400"
			></textarea>
		</div>

		{#if !isWeb()}
			<div class="space-y-2 rounded-xl bg-zinc-50 p-3.5 ring-1 ring-zinc-900/5 dark:bg-zinc-900/50 dark:ring-white/10">
				<label class="flex cursor-pointer items-start gap-2.5 text-sm text-zinc-800 dark:text-zinc-200">
					<input
						type="checkbox"
						bind:checked={includeLogs}
						onchange={loadLogsIfNeeded}
						class="mt-0.5 h-4 w-4 rounded border-zinc-300 text-accent-600 focus:ring-accent-500"
					/>
					<span>
						<span class="block font-medium">{t('support.includeLogsLabel')}</span>
						<span class="mt-0.5 block text-xs text-zinc-500 dark:text-zinc-400">{t('support.includeLogsHint')}</span>
					</span>
				</label>
				{#if includeLogs}
					<div class="flex items-center gap-3 pl-6 text-xs">
						{#if logsLoading}
							<span class="text-zinc-500 dark:text-zinc-400">{t('support.logsLoading')}</span>
						{:else if sanitizedLogs}
							<button
								type="button"
								onclick={() => (showLogPreview = !showLogPreview)}
								class="font-medium text-accent-600 hover:underline dark:text-accent-400"
							>
								{showLogPreview ? t('support.hideLogPreview') : t('support.showLogPreview')}
							</button>
						{:else}
							<span class="text-zinc-500 dark:text-zinc-400">{t('support.logsEmpty')}</span>
						{/if}
					</div>
					{#if showLogPreview && sanitizedLogs}
						<pre class="mt-2 max-h-48 overflow-auto rounded-lg bg-white p-2.5 font-mono text-[11px] text-zinc-700 ring-1 ring-zinc-900/5 dark:bg-zinc-950 dark:text-zinc-300 dark:ring-white/10">{sanitizedLogs}</pre>
					{/if}
				{/if}
			</div>
		{/if}

		{#if errorMsg}
			<div class="rounded-lg bg-red-50 px-3.5 py-2.5 text-sm text-red-700 ring-1 ring-red-600/15 dark:bg-red-950/40 dark:text-red-300 dark:ring-red-400/20" role="alert">
				{errorMsg}
			</div>
		{/if}

		{#if submittedId !== null}
			<div class="rounded-lg bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-800 ring-1 ring-emerald-600/15 dark:bg-emerald-950/40 dark:text-emerald-200 dark:ring-emerald-400/20" role="status">
				{tp('support.successMessage', { id: submittedId })}
			</div>
		{/if}

		<div class="flex flex-wrap items-center justify-between gap-3 pt-1">
			<p class="text-xs text-zinc-500 dark:text-zinc-400">{t('support.privacyNote')}</p>
			<button type="submit" disabled={submitting} class="btn-primary">
				{submitting ? t('support.sending') : t('support.submit')}
			</button>
		</div>
	</form>

	<section class="card space-y-3 p-5">
		<h2 class="text-sm font-medium text-zinc-900 dark:text-zinc-100">{t('support.alternativesTitle')}</h2>
		<p class="text-xs text-zinc-500 dark:text-zinc-400">{tp('support.alternativesDesc', { email: SUPPORT_EMAIL })}</p>
		<div class="flex flex-wrap gap-2">
			<button type="button" onclick={openGithub} class="btn-secondary">
				<svg class="h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.5"><path stroke-linecap="round" stroke-linejoin="round" d="M13.5 6H5.25A2.25 2.25 0 003 8.25v10.5A2.25 2.25 0 005.25 21h10.5A2.25 2.25 0 0018 18.75V10.5m-10.5 6L21 3m0 0h-5.25M21 3v5.25" /></svg>
				{t('support.openGithub')}
			</button>
			<button type="button" onclick={openMail} class="btn-secondary">
				<svg class="h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.5"><path stroke-linecap="round" stroke-linejoin="round" d="M21.75 6.75v10.5a2.25 2.25 0 01-2.25 2.25h-15a2.25 2.25 0 01-2.25-2.25V6.75m19.5 0A2.25 2.25 0 0019.5 4.5h-15a2.25 2.25 0 00-2.25 2.25m19.5 0v.243a2.25 2.25 0 01-1.07 1.916l-7.5 4.615a2.25 2.25 0 01-2.36 0L3.32 8.91a2.25 2.25 0 01-1.07-1.916V6.75" /></svg>
				{t('support.openEmail')}
			</button>
		</div>
	</section>
</div>
