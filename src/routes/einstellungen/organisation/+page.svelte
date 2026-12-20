<script lang="ts">
	import { onMount } from 'svelte';
	import TextInput from '../../../common/TextInput.svelte';
	import Select from '../../../common/Select.svelte';
	import { getOrganizationSettings, saveOrganizationSettings } from '$lib/db/settings';
	import { listCompanies, createCompany } from '$lib/db/companies';
	import {
		listDatevAccounts,
		createDatevAccount,
		updateDatevAccount,
		deleteDatevAccount,
		importDatevAccounts,
		seedStandardDatevAccounts
	} from '$lib/db/datev-accounts';
	import {
		BASE_DATEV_ACCOUNTS,
		DATEV_ACCOUNT_CATEGORIES,
		DATEV_DIRECTIONS,
		isValidDatevAccount,
		isValidDatevBuKey,
		parseDatevAccountDefaults,
		parseKontenplanCsv,
		serializeDatevAccountDefaults,
		type DatevAccountCategory,
		type DatevAccountDefaults,
		type DatevDirection
	} from '$lib/datev/accounts';
	import { t, tp, LOCALE_LABELS, setLocale, type Locale } from '$lib/i18n';
	import { LEGAL_COUNTRIES } from '$lib/legal';
	import type { DatevAccount, EInvoiceFormat } from '$lib/db/types';
	import { messageForUnknown } from '$lib/shared/errors';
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
	const datevSkrOptions = [
		{ value: '03', label: 'SKR03' },
		{ value: '04', label: 'SKR04' }
	];
	const categoryOptions = $derived(
		DATEV_ACCOUNT_CATEGORIES.map((value) => ({
			value,
			label: t(`settings.datevCategory.${value}`)
		}))
	);
	const directionOptions = $derived(
		DATEV_DIRECTIONS.map((value) => ({
			value,
			label: t(`settings.datevDirection.${value}`)
		}))
	);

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
		datev_private_accounts: '',
		datev_default_accounts: '{}'
	});

	let defaultAccounts = $state<Required<DatevAccountDefaults>>({
		bank: '',
		receivables: '',
		payables: '',
		privateOut: '',
		privateIn: '',
		expense: '',
		revenue19: '',
		revenue7: '',
		revenue0: ''
	});

	let loading = $state(true);
	let saving = $state(false);
	let companyId = $state(0);
	let accounts = $state<DatevAccount[]>([]);
	let busyAccounts = $state(false);
	let editingAccountId = $state<number | null>(null);

	type AccountDraft = {
		account_number: string;
		name: string;
		category: DatevAccountCategory;
		bu_key: string;
		direction: DatevDirection;
		match_pattern: string;
		notes: string;
		active: number;
	};

	const emptyAccountDraft = (): AccountDraft => ({
		account_number: '',
		name: '',
		category: 'aufwand',
		bu_key: '',
		direction: 'outflow',
		match_pattern: '',
		notes: '',
		active: 1
	});

	let newAccount = $state<AccountDraft>(emptyAccountDraft());
	let editAccount = $state<AccountDraft>(emptyAccountDraft());

	const basePlaceholders = $derived(BASE_DATEV_ACCOUNTS[form.datev_skr === '04' ? '04' : '03']);

	function syncDefaultsFromJson(raw: string | undefined) {
		const parsed = parseDatevAccountDefaults(raw);
		defaultAccounts = {
			bank: parsed.bank ?? '',
			receivables: parsed.receivables ?? '',
			payables: parsed.payables ?? '',
			privateOut: parsed.privateOut ?? '',
			privateIn: parsed.privateIn ?? '',
			expense: parsed.expense ?? '',
			revenue19: parsed.revenue19 ?? '',
			revenue7: parsed.revenue7 ?? '',
			revenue0: parsed.revenue0 ?? ''
		};
	}

	async function ensureCompanyId(): Promise<number> {
		const companies = await listCompanies();
		if (companies.length > 0) return companies[0].id;
		return createCompany({
			name: 'Standardfirma',
			legal_name: null,
			street: null,
			postal_code: null,
			city: null,
			country_code: 'DE',
			tax_number: null,
			vat_id: null,
			bank_account_holder: null,
			bank_iban: null,
			bank_bic: null,
			bank_name: null
		});
	}

	async function loadAccounts() {
		if (!companyId) companyId = await ensureCompanyId();
		accounts = await listDatevAccounts(companyId);
	}

	onMount(async () => {
		const data = await getOrganizationSettings();
		for (const key of Object.keys(data) as (keyof typeof data)[]) {
			(form as Record<string, unknown>)[key] = data[key] ?? '';
		}
		if (!data.einvoice_format) form.einvoice_format = 'plain';
		if (data.default_locale) setLocale(data.default_locale as Locale);
		syncDefaultsFromJson(data.datev_default_accounts);
		await loadAccounts().catch(() => {});
		loading = false;
	});

	// COMP-3.a: warn (UI-only, not enforced) when DE is selected with 'plain'.
	let einvoiceWarning = $derived(
		form.default_legal_country === 'DE' && form.einvoice_format === 'plain'
			? t('settings.einvoiceFormatDeWarning')
			: ''
	);

	async function handleSave() {
		for (const val of Object.values(defaultAccounts)) {
			if (val.trim() && !isValidDatevAccount(val)) {
				toasts.error(t('settings.datevAccountInvalid'));
				return;
			}
		}
		saving = true;
		try {
			const serializedDefaults = serializeDatevAccountDefaults(defaultAccounts);
			form.datev_default_accounts = serializedDefaults;
			await saveOrganizationSettings({ ...form, datev_default_accounts: serializedDefaults });
			setLocale(form.default_locale as Locale);
			toasts.success(t('settings.orgSaved'));
		} catch (err) {
			console.error('Failed to save organization settings:', err);
			toasts.error(t('settings.orgSaveError'));
		} finally {
			saving = false;
		}
	}

	async function handleAddAccount() {
		if (!isValidDatevAccount(newAccount.account_number) || !newAccount.name.trim()) {
			toasts.error(t('settings.datevAccountInvalid'));
			return;
		}
		if (newAccount.bu_key.trim() && !isValidDatevBuKey(newAccount.bu_key)) {
			toasts.error(t('settings.datevAccountBuInvalid'));
			return;
		}
		busyAccounts = true;
		try {
			await createDatevAccount({
				company_id: companyId || (await ensureCompanyId()),
				...newAccount
			});
			newAccount = emptyAccountDraft();
			await loadAccounts();
			toasts.success(t('settings.datevAccountSaved'));
		} catch (err) {
			toasts.error(messageForUnknown(err));
		} finally {
			busyAccounts = false;
		}
	}

	function startEditAccount(a: DatevAccount) {
		editingAccountId = a.id;
		editAccount = {
			account_number: a.account_number,
			name: a.name,
			category: a.category,
			bu_key: a.bu_key,
			direction: a.direction,
			match_pattern: a.match_pattern,
			notes: a.notes,
			active: a.active
		};
	}

	async function saveEditAccount() {
		if (!editingAccountId) return;
		if (!isValidDatevAccount(editAccount.account_number) || !editAccount.name.trim()) {
			toasts.error(t('settings.datevAccountInvalid'));
			return;
		}
		if (editAccount.bu_key.trim() && !isValidDatevBuKey(editAccount.bu_key)) {
			toasts.error(t('settings.datevAccountBuInvalid'));
			return;
		}
		busyAccounts = true;
		try {
			await updateDatevAccount(editingAccountId, editAccount);
			editingAccountId = null;
			await loadAccounts();
			toasts.success(t('settings.datevAccountSaved'));
		} catch (err) {
			toasts.error(messageForUnknown(err));
		} finally {
			busyAccounts = false;
		}
	}

	async function toggleAccountActive(a: DatevAccount) {
		busyAccounts = true;
		try {
			await updateDatevAccount(a.id, { active: a.active ? 0 : 1 });
			await loadAccounts();
		} catch (err) {
			toasts.error(messageForUnknown(err));
		} finally {
			busyAccounts = false;
		}
	}

	async function removeAccount(id: number) {
		busyAccounts = true;
		try {
			await deleteDatevAccount(id);
			if (editingAccountId === id) editingAccountId = null;
			await loadAccounts();
			toasts.success(t('settings.datevAccountDeleted'));
		} catch (err) {
			toasts.error(messageForUnknown(err));
		} finally {
			busyAccounts = false;
		}
	}

	async function handleCsvImport(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;
		busyAccounts = true;
		try {
			const parsed = parseKontenplanCsv(await file.text());
			const res = await importDatevAccounts(companyId || (await ensureCompanyId()), parsed.accounts, {
				defaults: parsed.defaults
			});
			await loadAccounts();
			if (Object.keys(parsed.defaults).length > 0) {
				const org = await getOrganizationSettings();
				form.datev_default_accounts = org.datev_default_accounts ?? '{}';
				syncDefaultsFromJson(form.datev_default_accounts);
			}
			toasts.success(tp('settings.datevAccountsImported', { created: res.created, updated: res.updated }));
		} catch (err) {
			toasts.error(messageForUnknown(err));
		} finally {
			input.value = '';
			busyAccounts = false;
		}
	}

	async function handleLoadStandard() {
		busyAccounts = true;
		try {
			const skr = form.datev_skr === '04' ? '04' : '03';
			const res = await seedStandardDatevAccounts(companyId || (await ensureCompanyId()), skr);
			await loadAccounts();
			toasts.success(tp('settings.datevAccountsImported', { created: res.created, updated: res.updated }));
		} catch (err) {
			toasts.error(messageForUnknown(err));
		} finally {
			busyAccounts = false;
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

		<section class="card space-y-4 p-5">
			<SectionHead eyebrow="Export" title="DATEV" desc={t('settingsUi.datevDesc')} />
			<div class="grid gap-3 md:grid-cols-3">
				<TextInput bind:value={form.datev_consultant_number} label={t('settings.datevConsultantNumber')} placeholder="1001" />
				<TextInput bind:value={form.datev_client_number} label={t('settings.datevClientNumber')} placeholder="10001" />
				<Select bind:value={form.datev_skr} label={t('settings.datevSkr')} options={datevSkrOptions} />
			</div>
			<TextInput
				bind:value={form.datev_private_accounts}
				label={t('settings.datevPrivateAccounts')}
				placeholder="Hauptkonto"
			/>
			<p class="text-xs text-zinc-500">{t('settings.datevPrivateAccountsHint')}</p>

			<div class="border-t border-zinc-200/80 pt-4 dark:border-zinc-700/70">
				<p class="text-sm font-medium text-zinc-900 dark:text-zinc-100">{t('settings.datevDefaultAccountsTitle')}</p>
				<p class="mt-0.5 text-xs text-zinc-500">{t('settings.datevDefaultAccountsHint')}</p>
				<div class="mt-3 grid gap-3 sm:grid-cols-3">
					<TextInput bind:value={defaultAccounts.bank} label={t('settings.datevAccBank')} placeholder={basePlaceholders.bank} />
					<TextInput bind:value={defaultAccounts.receivables} label={t('settings.datevAccReceivables')} placeholder={basePlaceholders.receivables} />
					<TextInput bind:value={defaultAccounts.payables} label={t('settings.datevAccPayables')} placeholder={basePlaceholders.payables} />
					<TextInput bind:value={defaultAccounts.privateOut} label={t('settings.datevAccPrivateOut')} placeholder={basePlaceholders.privateOut} />
					<TextInput bind:value={defaultAccounts.privateIn} label={t('settings.datevAccPrivateIn')} placeholder={basePlaceholders.privateIn} />
					<TextInput bind:value={defaultAccounts.expense} label={t('settings.datevAccExpense')} placeholder={basePlaceholders.expense} />
					<TextInput bind:value={defaultAccounts.revenue19} label={t('settings.datevAccRevenue19')} placeholder={basePlaceholders.revenue[19]} />
					<TextInput bind:value={defaultAccounts.revenue7} label={t('settings.datevAccRevenue7')} placeholder={basePlaceholders.revenue[7]} />
					<TextInput bind:value={defaultAccounts.revenue0} label={t('settings.datevAccRevenue0')} placeholder={basePlaceholders.revenue[0]} />
				</div>
			</div>
		</section>

		<SaveBar {saving} onsave={handleSave} />

		<section class="card space-y-4 p-5" data-testid="datev-accounts-section">
			<div class="flex flex-wrap items-start justify-between gap-3">
				<SectionHead eyebrow="DATEV" title={t('settings.datevAccountsTitle')} desc={t('settings.datevAccountsDesc')} />
				<div class="flex flex-wrap gap-2">
					<button type="button" class="btn-secondary text-xs" disabled={busyAccounts} onclick={handleLoadStandard}>
						{t('settings.datevAccountsLoadStandard')} (SKR{form.datev_skr})
					</button>
					<label class="btn-primary cursor-pointer text-xs" class:opacity-50={busyAccounts}>
						{t('settings.datevAccountsImportCsv')}
						<input
							type="file"
							accept=".csv,text/csv"
							class="sr-only"
							disabled={busyAccounts}
							onchange={handleCsvImport}
							data-testid="datev-accounts-import-input"
						/>
					</label>
				</div>
			</div>

			<div class="grid gap-3 rounded-xl bg-zinc-50/70 p-3 ring-1 ring-zinc-900/5 md:grid-cols-6 dark:bg-zinc-800/40 dark:ring-white/10">
				<TextInput bind:value={newAccount.account_number} label={t('settings.datevAccountNumber')} placeholder="4210" />
				<div class="md:col-span-2">
					<TextInput bind:value={newAccount.name} label={t('settings.datevAccountName')} placeholder="Miete" />
				</div>
				<Select bind:value={newAccount.category} label={t('settings.datevAccountCategory')} options={categoryOptions} />
				<TextInput bind:value={newAccount.bu_key} label={t('settings.datevAccountBuKey')} placeholder="9" />
				<Select bind:value={newAccount.direction} label={t('settings.datevAccountDirection')} options={directionOptions} />
				<div class="md:col-span-3">
					<TextInput bind:value={newAccount.match_pattern} label={t('settings.datevAccountPattern')} placeholder="Miete, Vermieter" />
				</div>
				<div class="md:col-span-2">
					<TextInput bind:value={newAccount.notes} label={t('settings.datevAccountNotes')} placeholder="" />
				</div>
				<div class="flex items-end">
					<button
						type="button"
						class="btn-primary w-full"
						disabled={busyAccounts || !newAccount.account_number.trim() || !newAccount.name.trim()}
						onclick={handleAddAccount}
						data-testid="datev-account-add-btn"
					>
						{t('settings.datevAccountAdd')}
					</button>
				</div>
			</div>

			{#if accounts.length === 0}
				<p class="py-4 text-center text-sm text-zinc-500 dark:text-zinc-400">{t('settings.datevAccountsEmpty')}</p>
			{:else}
				<div class="overflow-x-auto">
					<table class="w-full text-left text-xs">
						<thead>
							<tr class="border-b border-zinc-200 text-[11px] uppercase tracking-wider text-zinc-500 dark:border-zinc-700 dark:text-zinc-400">
								<th class="px-2 py-2 font-medium">{t('settings.datevAccountNumber')}</th>
								<th class="px-2 py-2 font-medium">{t('settings.datevAccountName')}</th>
								<th class="px-2 py-2 font-medium">{t('settings.datevAccountCategory')}</th>
								<th class="px-2 py-2 font-medium">BU</th>
								<th class="px-2 py-2 font-medium">{t('settings.datevAccountDirection')}</th>
								<th class="px-2 py-2 font-medium">{t('settings.datevAccountPattern')}</th>
								<th class="px-2 py-2 text-center font-medium">{t('settings.datevAccountActive')}</th>
								<th class="px-2 py-2 text-right font-medium">{t('common.action')}</th>
							</tr>
						</thead>
						<tbody>
							{#each accounts as acc (acc.id)}
								<tr
									data-testid="datev-account-row"
									class="border-b border-zinc-100 last:border-0 dark:border-zinc-700/50 {acc.active ? '' : 'opacity-50'}"
								>
									{#if editingAccountId === acc.id}
										<td class="px-2 py-1.5"><input bind:value={editAccount.account_number} aria-label={t('settings.datevAccountNumber')} class="input-base input-valid w-20 px-2 py-1 text-xs tabular-nums" /></td>
										<td class="px-2 py-1.5"><input bind:value={editAccount.name} aria-label={t('settings.datevAccountName')} class="input-base input-valid w-40 px-2 py-1 text-xs" /></td>
										<td class="px-2 py-1.5">
											<select bind:value={editAccount.category} aria-label={t('settings.datevAccountCategory')} class="input-base input-valid px-2 py-1 text-xs">
												{#each categoryOptions as opt}<option value={opt.value}>{opt.label}</option>{/each}
											</select>
										</td>
										<td class="px-2 py-1.5"><input bind:value={editAccount.bu_key} aria-label={t('settings.datevAccountBuKey')} class="input-base input-valid w-12 px-2 py-1 text-xs tabular-nums" /></td>
										<td class="px-2 py-1.5">
											<select bind:value={editAccount.direction} aria-label={t('settings.datevAccountDirection')} class="input-base input-valid px-2 py-1 text-xs">
												{#each directionOptions as opt}<option value={opt.value}>{opt.label}</option>{/each}
											</select>
										</td>
										<td class="px-2 py-1.5"><input bind:value={editAccount.match_pattern} aria-label={t('settings.datevAccountPattern')} class="input-base input-valid w-44 px-2 py-1 text-xs" /></td>
										<td class="px-2 py-1.5 text-center">
											<input type="checkbox" checked={editAccount.active === 1} onchange={(e) => (editAccount.active = e.currentTarget.checked ? 1 : 0)} aria-label={t('settings.datevAccountActive')} />
										</td>
										<td class="px-2 py-1.5 text-right whitespace-nowrap">
											<button type="button" class="btn-primary px-2 py-1 text-xs" disabled={busyAccounts} onclick={saveEditAccount}>{t('common.save')}</button>
											<button type="button" class="btn-secondary ml-1 px-2 py-1 text-xs" onclick={() => (editingAccountId = null)}>{t('common.cancel')}</button>
										</td>
									{:else}
										<td class="px-2 py-2 font-mono font-medium tabular-nums text-zinc-900 dark:text-zinc-100">{acc.account_number}</td>
										<td class="px-2 py-2 font-medium text-zinc-800 dark:text-zinc-200" title={acc.notes}>{acc.name}</td>
										<td class="px-2 py-2 text-zinc-600 dark:text-zinc-300">{t(`settings.datevCategory.${acc.category}`)}</td>
										<td class="px-2 py-2 font-mono tabular-nums text-zinc-600 dark:text-zinc-300">{acc.bu_key || '—'}</td>
										<td class="px-2 py-2 text-zinc-600 dark:text-zinc-300">{t(`settings.datevDirection.${acc.direction}`)}</td>
										<td class="max-w-[14rem] truncate px-2 py-2 text-zinc-500 dark:text-zinc-400" title={acc.match_pattern}>{acc.match_pattern || '—'}</td>
										<td class="px-2 py-2 text-center">
											<input
												type="checkbox"
												checked={acc.active === 1}
												onchange={() => toggleAccountActive(acc)}
												aria-label={t('settings.datevAccountActive')}
												disabled={busyAccounts}
											/>
										</td>
										<td class="px-2 py-2 text-right whitespace-nowrap">
											<button type="button" class="btn-secondary px-2 py-1 text-xs" onclick={() => startEditAccount(acc)}>{t('common.edit')}</button>
											<button type="button" class="btn-secondary ml-1 px-2 py-1 text-xs text-red-600 dark:text-red-400" disabled={busyAccounts} onclick={() => removeAccount(acc.id)}>{t('common.delete')}</button>
										</td>
									{/if}
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{/if}
		</section>
	</div>
{/if}
