<script lang="ts">
	// Local mode: the user's own SMTP server for invoice mails ($lib/mail, password in OS keyring).
	// Cloud mode: Clankbook sends invoices via its central email account by default; users on paid
	// plans may optionally enable their own SMTP server here (password sealed on the server).
	import { onMount } from 'svelte';
	import TextInput from '../../../common/TextInput.svelte';
	import {
		smtpConfig,
		saveSmtpConfig,
		setSmtpPassword,
		sendSmtp,
		getCloudSmtpConfig,
		saveCloudSmtpConfig,
		deleteCloudSmtpConfig,
		testCloudSmtp,
		type SmtpConfig
	} from '$lib/mail';
	import { cloud, CloudError } from '$lib/cloud';
	import { session } from '$lib/session.svelte';
	import { messageForUnknown } from '$lib/shared/errors';
	import { t, tp } from '$lib/i18n';
	import SectionHead from '../SectionHead.svelte';
	import SaveBar from '../SaveBar.svelte';

	const isCloud = cloud() !== null;
	const isTrial = $derived(isCloud && !!session.company?.trialEndsAt);
	const saved = isCloud ? null : smtpConfig();

	let loading = $state(isCloud);
	let enabled = $state(false);
	let hasStoredPassword = $state(!!saved);
	let host = $state(saved?.host ?? '');
	let port = $state(String(saved?.port ?? 587));
	let security = $state<SmtpConfig['security']>(saved?.security ?? 'starttls');
	let username = $state(saved?.username ?? '');
	let password = $state('');
	let fromName = $state(saved?.fromName ?? '');
	let fromEmail = $state(saved?.fromEmail ?? '');
	let busy = $state(false);
	let feedback = $state('');
	let failed = $state(false);

	const PORTS = { starttls: '587', tls: '465' };
	const fieldsValid = $derived(!!host.trim() && Number(port) > 0 && /^\S+@\S+\.\S+$/.test(fromEmail.trim()));
	const complete = $derived(isCloud ? (!enabled || fieldsValid) : fieldsValid);

	onMount(async () => {
		if (!isCloud) return;
		try {
			const c = await getCloudSmtpConfig();
			enabled = c.enabled;
			host = c.host;
			port = String(c.port || 587);
			security = c.security;
			username = c.username;
			fromName = c.from_name;
			fromEmail = c.from_email;
			hasStoredPassword = c.has_password;
		} catch (e) {
			failed = true;
			feedback = messageForUnknown(e);
		} finally {
			loading = false;
		}
	});

	function changeSecurity() {
		// Follow the usual port unless the user typed their own.
		if (Object.values(PORTS).includes(port)) port = PORTS[security];
	}

	async function save(): Promise<SmtpConfig> {
		if (isCloud) {
			const res = await saveCloudSmtpConfig({
				enabled,
				host: host.trim(),
				port: Number(port) || 587,
				security,
				username: username.trim(),
				...(password ? { password } : {}),
				from_name: fromName.trim(),
				from_email: fromEmail.trim()
			});
			password = '';
			hasStoredPassword = res.has_password;
			return {
				host: res.host,
				port: res.port,
				security: res.security,
				username: res.username,
				fromName: res.from_name,
				fromEmail: res.from_email
			};
		}
		const c: SmtpConfig = {
			host: host.trim(),
			port: Number(port),
			security,
			username: username.trim(),
			fromName: fromName.trim(),
			fromEmail: fromEmail.trim()
		};
		// Empty field = keep the stored password.
		if (password) {
			await setSmtpPassword(password);
			password = '';
			hasStoredPassword = true;
		}
		saveSmtpConfig(c);
		return c;
	}

	async function run(fn: () => Promise<string>) {
		busy = true;
		feedback = '';
		failed = false;
		try {
			feedback = await fn();
		} catch (e) {
			failed = true;
			feedback =
				e instanceof CloudError && e.code === 'subscription_required'
					? t('smtpSettings.cloudTrialNote')
					: messageForUnknown(e);
		} finally {
			busy = false;
		}
	}

	const handleSave = () =>
		run(async () => {
			await save();
			return t('smtpSettings.saved');
		});

	// Saves first: the test must use exactly what later sends the invoices.
	const handleTest = () =>
		run(async () => {
			const c = await save();
			if (isCloud) {
				const res = await testCloudSmtp(c.fromEmail || undefined);
				return tp('smtpSettings.testSent', { to: res.to });
			}
			await sendSmtp(c, { to: c.fromEmail, subject: t('smtpSettings.testSubject'), text: t('smtpSettings.testText') });
			return tp('smtpSettings.testSent', { to: c.fromEmail });
		});

	const handleReset = () =>
		run(async () => {
			await deleteCloudSmtpConfig();
			enabled = false;
			host = '';
			port = '587';
			security = 'starttls';
			username = '';
			password = '';
			fromName = '';
			fromEmail = '';
			hasStoredPassword = false;
			return t('smtpSettings.saved');
		});
</script>

<section class="card space-y-5 p-5">
	<SectionHead eyebrow={t('settings.email')} title={t('smtpSettings.title')} desc={t('smtpSettings.desc')} />

	{#if isCloud}
		<div class="rounded-xl bg-accent-50/70 p-4 text-sm ring-1 ring-accent-600/15 dark:bg-accent-950/30 dark:ring-accent-400/20">
			<p class="font-medium text-accent-900 dark:text-accent-200">{t('smtpSettings.cloudDefaultTitle')}</p>
			<p class="mt-1 text-xs leading-relaxed text-accent-800/90 dark:text-accent-300/90">{t('smtpSettings.cloudDefaultDesc')}</p>
			{#if isTrial}
				<p class="mt-2 text-xs font-medium text-amber-700 dark:text-amber-300">{t('smtpSettings.cloudTrialNote')}</p>
			{/if}
		</div>

		{#if !loading}
			<label class="flex w-fit cursor-pointer items-center gap-2 text-sm font-medium text-zinc-800 dark:text-zinc-200">
				<input type="checkbox" class="h-4 w-4 accent-accent-600" bind:checked={enabled} disabled={isTrial} />
				{t('smtpSettings.cloudEnableCustom')}
			</label>
		{/if}
	{/if}

	{#if !loading && (!isCloud || enabled || host)}
		<div class="grid gap-3 md:grid-cols-2">
			<TextInput bind:value={host} label={t('smtpSettings.host')} placeholder="smtp.example.com" disabled={isTrial} />
			<div class="grid grid-cols-2 gap-3">
				<div class="flex flex-col gap-1.5">
					<label class="label" for="smtp-security">{t('smtpSettings.security')}</label>
					<select id="smtp-security" class="input-base input-valid" bind:value={security} onchange={changeSecurity} disabled={isTrial}>
						<option value="starttls">STARTTLS</option>
						<option value="tls">SSL/TLS</option>
					</select>
				</div>
				<TextInput bind:value={port} label={t('smtpSettings.port')} type="number" placeholder="587" disabled={isTrial} />
			</div>
			<TextInput bind:value={username} label={t('smtpSettings.username')} disabled={isTrial} />
			<div class="flex flex-col gap-1.5">
				<label class="label" for="smtp-password">{t('smtpSettings.password')}</label>
				<input
					id="smtp-password"
					type="password"
					autocomplete="off"
					class="input-base input-valid"
					bind:value={password}
					disabled={isTrial}
					placeholder={hasStoredPassword ? t('smtpSettings.passwordKeep') : ''}
				/>
			</div>
			<TextInput bind:value={fromName} label={t('smtpSettings.fromName')} disabled={isTrial} />
			<TextInput bind:value={fromEmail} label={t('smtpSettings.fromEmail')} type="email" placeholder="rechnung@example.com" disabled={isTrial} />
		</div>
		<p class="text-xs text-zinc-500 dark:text-zinc-400">
			{t('smtpSettings.passwordNote')}
			{isCloud ? t('smtpSettings.cloudPasswordNote') : t('aiSettings.keyringNote')}
		</p>
	{/if}

	{#if !loading && (!isCloud || !isTrial)}
		<SaveBar saving={busy} disabled={!complete} onsave={handleSave}>
			{#if isCloud && (enabled || host)}
				<button type="button" onclick={handleReset} disabled={busy} class="btn-secondary">
					{t('smtpSettings.cloudResetDefault')}
				</button>
			{/if}
			{#if !isCloud || fieldsValid}
				<button type="button" onclick={handleTest} disabled={busy || !fieldsValid} class="btn-secondary">
					{t('smtpSettings.test')}
				</button>
			{/if}
		</SaveBar>
	{/if}
	{#if feedback}
		<p class="flex items-center gap-1.5 text-xs {failed ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'}">
			<span class="h-1.5 w-1.5 shrink-0 rounded-full {failed ? 'bg-red-500' : 'bg-emerald-500'}"></span>{feedback}
		</p>
	{/if}

	<div class="rounded-xl bg-zinc-50/80 p-3.5 text-xs leading-relaxed text-zinc-600 ring-1 ring-zinc-900/5 dark:bg-zinc-900/50 dark:text-zinc-300 dark:ring-white/10">
		<p class="font-medium text-zinc-800 dark:text-zinc-100">{t('smtpSettings.howToSendTitle')}</p>
		<p class="mt-1">{t('smtpSettings.howToSendDesc')}</p>
	</div>
</section>
