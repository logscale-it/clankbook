<script lang="ts">
	import { onMount } from 'svelte';
	import TextInput from '../../../common/TextInput.svelte';
	import Select from '../../../common/Select.svelte';
	import { getOrganizationSettings, saveOrganizationSettings } from '$lib/db/settings';
	import { t, LOCALE_LABELS, setLocale, type Locale } from '$lib/i18n';
	import { LEGAL_COUNTRIES } from '$lib/legal';
	import type { EInvoiceFormat } from '$lib/db/types';
	import { toasts } from '$lib/ui/toasts.svelte';
	import SectionHead from '../SectionHead.svelte';
	import SaveBar from '../SaveBar.svelte';
	import FormSkeleton from '../FormSkeleton.svelte';

	const localeOptions = Object.entries(LOCALE_LABELS).map(([value, label]) => ({ value, label }));
	const legalCountryOptions = LEGAL_COUNTRIES.map((c) => ({ value: c.value, label: c.label }));
	const einvoiceFormatOptions: { value: EInvoiceFormat; label: string }[] = [
		{ value: 'plain', label: t('settings.einvoiceFormatPlain') },
		{ value: 'zugferd', label: t('settings.einvoiceFormatZugferd') },
		{ value: 'xrechnung', label: t('settings.einvoiceFormatXrechnung') }
	];

	let form = $state({
		name: '',
		country: '',
		address: '',
		street: '',
		postal_code: '',
		city: '',
		email: '',
		phone_number: '',
		registering_id: '',
		bank_name: '',
		bank_iban: '',
		bank_account_holder: '',
		vatin: '',
		website: '',
		default_locale: 'de',
		default_legal_country: 'DE',
		einvoice_format: 'plain' as EInvoiceFormat,
		datev_consultant_number: '',
		datev_client_number: '',
		datev_skr: '03',
		datev_account_length: 4,
		datev_fiscal_year_start: '01-01',
		datev_tax_method: 'soll' as 'soll' | 'ist',
		datev_private_accounts: '',
		datev_default_accounts: '{}'
	});

	let loading = $state(true);
	let saving = $state(false);

	onMount(async () => {
		const data = await getOrganizationSettings();
		for (const key of Object.keys(data) as (keyof typeof data)[]) {
			(form as Record<string, unknown>)[key] = data[key] ?? '';
		}
		if (!data.einvoice_format) form.einvoice_format = 'plain';
		form.datev_account_length = Number(data.datev_account_length ?? 4) || 4;
		form.datev_fiscal_year_start = data.datev_fiscal_year_start || '01-01';
		form.datev_tax_method = data.datev_tax_method === 'ist' ? 'ist' : 'soll';
		if (data.default_locale) setLocale(data.default_locale as Locale);
		loading = false;
	});

	// COMP-3.a: warn (UI-only, not enforced) when DE is selected with 'plain'.
	let einvoiceWarning = $derived(
		form.default_legal_country === 'DE' && form.einvoice_format === 'plain'
			? t('settings.einvoiceFormatDeWarning')
			: ''
	);

	async function handleSave() {
		saving = true;
		try {
			await saveOrganizationSettings({ ...form });
			setLocale(form.default_locale as Locale);
			toasts.success(t('settings.orgSaved'));
		} catch (err) {
			console.error('Failed to save organization settings:', err);
			toasts.error(t('settings.orgSaveError'));
		} finally {
			saving = false;
		}
	}
</script>

{#if loading}
	<section class="card p-5"><FormSkeleton fields={8} /></section>
{:else}
	<div class="space-y-6">
		<section class="card space-y-4 p-5">
			<SectionHead eyebrow={t('settingsUi.masterEyebrow')} title={t('settings.orgTitle')} desc={t('settingsUi.masterDesc')} />
			<div class="grid gap-3 md:grid-cols-2">
				<TextInput bind:value={form.name} label={t('common.name')} />
				<TextInput bind:value={form.country} label={t('settings.country')} />
				<TextInput bind:value={form.street} label={t('settings.streetLabel')} placeholder={t('settings.streetPlaceholder')} />
				<TextInput bind:value={form.postal_code} label={t('settings.postalCode')} placeholder={t('settings.postalCodePlaceholder')} />
				<TextInput bind:value={form.city} label={t('settings.cityLabel')} placeholder={t('settings.cityPlaceholder')} />
				<TextInput bind:value={form.email} label={t('settings.email')} type="email" />
				<TextInput bind:value={form.phone_number} label={t('settings.phoneNumber')} />
				<TextInput bind:value={form.website} label={t('settings.websiteLabel')} />
			</div>
		</section>

		<section class="card space-y-4 p-5">
			<SectionHead eyebrow={t('settingsUi.taxEyebrow')} title={t('settingsUi.taxTitle')} desc={t('settingsUi.taxDesc')} />
			<div class="grid gap-3 md:grid-cols-2">
				<TextInput bind:value={form.registering_id} label={t('settings.registeringId')} />
				<TextInput bind:value={form.vatin} label={t('settings.vatinLabel')} />
				<TextInput bind:value={form.bank_name} label={t('settings.bankName')} />
				<TextInput bind:value={form.bank_account_holder} label={t('settings.accountHolder')} />
				<TextInput bind:value={form.bank_iban} label={t('settings.bankIban')} />
			</div>
		</section>

		<section class="card space-y-4 p-5">
			<SectionHead eyebrow={t('settingsUi.billingEyebrow')} title={t('settingsUi.billingTitle')} desc={t('settingsUi.billingDesc')} />
			<div class="grid gap-3 md:grid-cols-2">
				<Select bind:value={form.default_locale} label={t('settings.defaultLocale')} options={localeOptions} />
				<Select bind:value={form.default_legal_country} label={t('settings.defaultLegalCountry')} options={legalCountryOptions} />
				<div class="md:col-span-2">
					<Select bind:value={form.einvoice_format} label={t('settings.einvoiceFormatLabel')} options={einvoiceFormatOptions} />
					{#if einvoiceWarning}
						<p class="mt-1.5 text-xs text-amber-600 dark:text-amber-400">{einvoiceWarning}</p>
					{/if}
				</div>
			</div>
		</section>

		<section class="card flex flex-wrap items-center justify-between gap-3 p-5">
			<div class="space-y-1">
				<SectionHead eyebrow="Export" title="DATEV" desc={t('settings.datevMovedHint')} />
			</div>
			<a href="/einstellungen/datev" class="btn-secondary shrink-0 text-xs">{t('settings.datevOpenSettings')}</a>
		</section>

		<SaveBar {saving} onsave={handleSave} />
	</div>
{/if}
