<script lang="ts">
	import { onMount } from 'svelte';
	import TextInput from '../../../common/TextInput.svelte';
	import Select from '../../../common/Select.svelte';
	import { getOrganizationSettings, saveOrganizationSettings } from '$lib/db/settings';
	import { listCompanies, createCompany } from '$lib/db/companies';
	import { listCustomers } from '$lib/db/customers';
	import {
		listDatevAccounts,
		createDatevAccount,
		updateDatevAccount,
		deleteDatevAccount,
		importDatevAccounts,
		seedStandardDatevAccounts
	} from '$lib/db/datev-accounts';
	import {
		listBankBookingRules,
		createBankBookingRule,
		updateBankBookingRule,
		deleteBankBookingRule
	} from '$lib/db/bank-booking-rules';
	import {
		BASE_DATEV_ACCOUNTS,
		DATEV_ACCOUNT_CATEGORIES,
		DATEV_DIRECTIONS,
		isValidAccountLength,
		isValidDatevAccount,
		isValidDatevBuKey,
		isValidFiscalYearStart,
		isValidRegexPattern,
		parseDatevAccountDefaults,
		parseKontenplanCsv,
		serializeDatevAccountDefaults,
		type BankRuleDirection,
		type BankRuleMatchMode,
		type DatevAccountCategory,
		type DatevAccountDefaults,
		type DatevDirection,
		type DatevTaxMethod
	} from '$lib/datev/accounts';
	import { t, tp } from '$lib/i18n';
	import type { BankBookingRule, Customer, DatevAccount, EInvoiceFormat } from '$lib/db/types';
	import { messageForUnknown } from '$lib/shared/errors';
	import { toasts } from '$lib/ui/toasts.svelte';
	import SectionHead from '../SectionHead.svelte';
	import SaveBar from '../SaveBar.svelte';
	import FormSkeleton from '../FormSkeleton.svelte';

	const datevSkrOptions = [
		{ value: '03', label: 'SKR03' },
		{ value: '04', label: 'SKR04' }
	];
	const accountLengthOptions = [
		{ value: '4', label: '4 Stellen (Standard)' },
		{ value: '5', label: '5 Stellen' },
		{ value: '6', label: '6 Stellen' },
		{ value: '7', label: '7 Stellen' },
		{ value: '8', label: '8 Stellen' }
	];
	const taxMethodOptions = $derived([
		{ value: 'soll', label: t('settings.datevTaxMethodSoll') },
		{ value: 'ist', label: t('settings.datevTaxMethodIst') }
	]);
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
	const ruleDirectionOptions = $derived([
		{ value: 'any', label: t('settings.bankRuleDirAny') },
		{ value: 'in', label: t('settings.bankRuleDirIn') },
		{ value: 'out', label: t('settings.bankRuleDirOut') }
	]);
	const ruleMatchModeOptions = $derived([
		{ value: 'contains', label: t('settings.bankRuleModeContains') },
		{ value: 'regex', label: t('settings.bankRuleModeRegex') }
	]);

	let orgForm = $state({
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
		datev_tax_method: 'soll' as DatevTaxMethod,
		datev_private_accounts: '',
		datev_default_accounts: '{}'
	});

	let accountLengthStr = $state('4');

	let defaultAccounts = $state<Required<DatevAccountDefaults>>({
		bank: '',
		receivables: '',
		payables: '',
		privateOut: '',
		privateIn: '',
		clearing: '',
		expense: '',
		revenue19: '',
		revenue7: '',
		revenue0: ''
	});

	let loading = $state(true);
	let saving = $state(false);
	let companyId = $state(0);
	let customers = $state<Customer[]>([]);
	let accounts = $state<DatevAccount[]>([]);
	let bookingRules = $state<BankBookingRule[]>([]);
	let busyAccounts = $state(false);
	let busyRules = $state(false);
	let editingAccountId = $state<number | null>(null);
	let editingRuleId = $state<number | null>(null);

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

	type RuleDraft = {
		priority: string;
		name: string;
		partner_name_pattern: string;
		partner_match_mode: BankRuleMatchMode;
		partner_iban: string;
		payment_reference_pattern: string;
		transaction_type: string;
		direction: BankRuleDirection;
		contra_account: string;
		bu_key: string;
		customer_id: string;
		booking_text_template: string;
		active: number;
	};

	const emptyRuleDraft = (): RuleDraft => ({
		priority: '100',
		name: '',
		partner_name_pattern: '',
		partner_match_mode: 'contains',
		partner_iban: '',
		payment_reference_pattern: '',
		transaction_type: '',
		direction: 'out',
		contra_account: '',
		bu_key: '',
		customer_id: '',
		booking_text_template: '',
		active: 1
	});

	let newAccount = $state<AccountDraft>(emptyAccountDraft());
	let editAccount = $state<AccountDraft>(emptyAccountDraft());
	let newRule = $state<RuleDraft>(emptyRuleDraft());
	let editRule = $state<RuleDraft>(emptyRuleDraft());

	const basePlaceholders = $derived(BASE_DATEV_ACCOUNTS[orgForm.datev_skr === '04' ? '04' : '03']);
	const customerOptions = $derived([
		{ value: '', label: '—' },
		...customers.map((c) => ({
			value: String(c.id),
			label: c.datev_account ? `${c.name} (${c.datev_account})` : c.name
		}))
	]);

	function syncDefaultsFromJson(raw: string | undefined) {
		const parsed = parseDatevAccountDefaults(raw);
		defaultAccounts = {
			bank: parsed.bank ?? '',
			receivables: parsed.receivables ?? '',
			payables: parsed.payables ?? '',
			privateOut: parsed.privateOut ?? '',
			privateIn: parsed.privateIn ?? '',
			clearing: parsed.clearing ?? '',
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

	async function loadAllLists() {
		if (!companyId) companyId = await ensureCompanyId();
		const [accs, rules, custs] = await Promise.all([
			listDatevAccounts(companyId).catch(() => []),
			listBankBookingRules(companyId).catch(() => []),
			listCustomers(companyId).catch(() => [])
		]);
		accounts = accs;
		bookingRules = rules;
		customers = custs;
	}

	onMount(async () => {
		const data = await getOrganizationSettings();
		for (const key of Object.keys(data) as (keyof typeof data)[]) {
			(orgForm as Record<string, unknown>)[key] = data[key] ?? '';
		}
		if (!data.einvoice_format) orgForm.einvoice_format = 'plain';
		orgForm.datev_account_length = Number(data.datev_account_length ?? 4) || 4;
		accountLengthStr = String(orgForm.datev_account_length);
		orgForm.datev_fiscal_year_start = data.datev_fiscal_year_start || '01-01';
		orgForm.datev_tax_method = data.datev_tax_method === 'ist' ? 'ist' : 'soll';
		syncDefaultsFromJson(data.datev_default_accounts);
		await loadAllLists();
		loading = false;
	});

	async function handleSaveSettings() {
		const accLen = Number(accountLengthStr);
		if (!isValidAccountLength(accLen)) {
			toasts.error(t('settings.datevAccountInvalid'));
			return;
		}
		if (!isValidFiscalYearStart(orgForm.datev_fiscal_year_start)) {
			toasts.error('Wirtschaftsjahresbeginn bitte im Format MM-TT angeben (z. B. 01-01).');
			return;
		}
		for (const val of Object.values(defaultAccounts)) {
			if (val.trim() && !isValidDatevAccount(val)) {
				toasts.error(t('settings.datevAccountInvalid'));
				return;
			}
		}
		saving = true;
		try {
			const serializedDefaults = serializeDatevAccountDefaults(defaultAccounts);
			orgForm.datev_account_length = accLen;
			orgForm.datev_default_accounts = serializedDefaults;
			await saveOrganizationSettings({
				...orgForm,
				datev_account_length: accLen,
				datev_default_accounts: serializedDefaults
			});
			toasts.success(t('settings.datevSaved'));
		} catch (err) {
			toasts.error(messageForUnknown(err));
		} finally {
			saving = false;
		}
	}

	function validateRuleDraft(d: RuleDraft): string | null {
		const prio = Number(d.priority);
		if (!Number.isInteger(prio) || prio < -10000 || prio > 10000) {
			return 'Priorität muss eine ganze Zahl sein.';
		}
		if (!d.contra_account.trim() && !d.customer_id) {
			return 'Bitte Gegenkonto oder Kontakt angeben.';
		}
		if (d.contra_account.trim() && !isValidDatevAccount(d.contra_account)) {
			return t('settings.datevAccountInvalid');
		}
		if (d.bu_key.trim() && !isValidDatevBuKey(d.bu_key)) {
			return t('settings.datevAccountBuInvalid');
		}
		if (d.partner_match_mode === 'regex' && d.partner_name_pattern.trim() && !isValidRegexPattern(d.partner_name_pattern.trim())) {
			return 'Ungültiger regulärer Ausdruck im Partner-Muster.';
		}
		return null;
	}

	async function handleAddRule() {
		const err = validateRuleDraft(newRule);
		if (err) {
			toasts.error(err);
			return;
		}
		busyRules = true;
		try {
			await createBankBookingRule({
				company_id: companyId || (await ensureCompanyId()),
				priority: Number(newRule.priority),
				name: newRule.name,
				partner_name_pattern: newRule.partner_name_pattern,
				partner_match_mode: newRule.partner_match_mode,
				partner_iban: newRule.partner_iban,
				payment_reference_pattern: newRule.payment_reference_pattern,
				transaction_type: newRule.transaction_type,
				direction: newRule.direction,
				contra_account: newRule.contra_account,
				bu_key: newRule.bu_key,
				customer_id: newRule.customer_id ? Number(newRule.customer_id) : null,
				booking_text_template: newRule.booking_text_template,
				active: newRule.active
			});
			newRule = emptyRuleDraft();
			await loadAllLists();
			toasts.success(t('settings.bankRuleSaved'));
		} catch (e) {
			toasts.error(messageForUnknown(e));
		} finally {
			busyRules = false;
		}
	}

	function startEditRule(r: BankBookingRule) {
		editingRuleId = r.id;
		editRule = {
			priority: String(r.priority),
			name: r.name,
			partner_name_pattern: r.partner_name_pattern,
			partner_match_mode: r.partner_match_mode,
			partner_iban: r.partner_iban,
			payment_reference_pattern: r.payment_reference_pattern,
			transaction_type: r.transaction_type,
			direction: r.direction,
			contra_account: r.contra_account,
			bu_key: r.bu_key,
			customer_id: r.customer_id != null ? String(r.customer_id) : '',
			booking_text_template: r.booking_text_template,
			active: r.active
		};
	}

	async function saveEditRule() {
		if (!editingRuleId) return;
		const err = validateRuleDraft(editRule);
		if (err) {
			toasts.error(err);
			return;
		}
		busyRules = true;
		try {
			await updateBankBookingRule(editingRuleId, {
				priority: Number(editRule.priority),
				name: editRule.name,
				partner_name_pattern: editRule.partner_name_pattern,
				partner_match_mode: editRule.partner_match_mode,
				partner_iban: editRule.partner_iban,
				payment_reference_pattern: editRule.payment_reference_pattern,
				transaction_type: editRule.transaction_type,
				direction: editRule.direction,
				contra_account: editRule.contra_account,
				bu_key: editRule.bu_key,
				customer_id: editRule.customer_id ? Number(editRule.customer_id) : null,
				booking_text_template: editRule.booking_text_template,
				active: editRule.active
			});
			editingRuleId = null;
			await loadAllLists();
			toasts.success(t('settings.bankRuleSaved'));
		} catch (e) {
			toasts.error(messageForUnknown(e));
		} finally {
			busyRules = false;
		}
	}

	async function toggleRuleActive(r: BankBookingRule) {
		busyRules = true;
		try {
			await updateBankBookingRule(r.id, { active: r.active ? 0 : 1 });
			await loadAllLists();
		} catch (e) {
			toasts.error(messageForUnknown(e));
		} finally {
			busyRules = false;
		}
	}

	async function removeRule(id: number) {
		busyRules = true;
		try {
			await deleteBankBookingRule(id);
			if (editingRuleId === id) editingRuleId = null;
			await loadAllLists();
			toasts.success(t('settings.bankRuleDeleted'));
		} catch (e) {
			toasts.error(messageForUnknown(e));
		} finally {
			busyRules = false;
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
			await loadAllLists();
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
			await loadAllLists();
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
			await loadAllLists();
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
			await loadAllLists();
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
			await loadAllLists();
			if (Object.keys(parsed.defaults).length > 0) {
				const org = await getOrganizationSettings();
				orgForm.datev_default_accounts = org.datev_default_accounts ?? '{}';
				syncDefaultsFromJson(orgForm.datev_default_accounts);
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
			const skr = orgForm.datev_skr === '04' ? '04' : '03';
			const res = await seedStandardDatevAccounts(companyId || (await ensureCompanyId()), skr);
			await loadAllLists();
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
		<datalist id="datev-settings-accounts">
			{#each accounts as a (a.id)}
				<option value={a.account_number}>{a.account_number} – {a.name}</option>
			{/each}
		</datalist>

		<section class="card space-y-4 p-5" data-testid="datev-mandant-section">
			<SectionHead eyebrow="Export" title="DATEV-Mandanteneinstellungen" desc={t('settingsUi.datevDesc')} />
			<div class="grid gap-3 md:grid-cols-3">
				<TextInput bind:value={orgForm.datev_consultant_number} label={t('settings.datevConsultantNumber')} placeholder="419110" />
				<TextInput bind:value={orgForm.datev_client_number} label={t('settings.datevClientNumber')} placeholder="10427" />
				<Select bind:value={orgForm.datev_skr} label={t('settings.datevSkr')} options={datevSkrOptions} />
				<Select bind:value={accountLengthStr} label={t('settings.datevAccountLength')} options={accountLengthOptions} />
				<TextInput bind:value={orgForm.datev_fiscal_year_start} label={t('settings.datevFiscalYearStart')} placeholder="01-01" />
				<Select bind:value={orgForm.datev_tax_method} label={t('settings.datevTaxMethod')} options={taxMethodOptions} />
			</div>
			<TextInput
				bind:value={orgForm.datev_private_accounts}
				label={t('settings.datevPrivateAccounts')}
				placeholder="Hauptkonto"
			/>
			<p class="text-xs text-zinc-500">{t('settings.datevPrivateAccountsHint')}</p>

			<div class="border-t border-zinc-200/80 pt-4 dark:border-zinc-700/70">
				<p class="text-sm font-medium text-zinc-900 dark:text-zinc-100">{t('settings.datevDefaultAccountsTitle')}</p>
				<p class="mt-0.5 text-xs text-zinc-500">{t('settings.datevDefaultAccountsHint')}</p>
				<div class="mt-3 grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
					<TextInput bind:value={defaultAccounts.bank} label={t('settings.datevAccBank')} placeholder={basePlaceholders.bank} />
					<TextInput bind:value={defaultAccounts.receivables} label={t('settings.datevAccReceivables')} placeholder={basePlaceholders.receivables} />
					<TextInput bind:value={defaultAccounts.payables} label={t('settings.datevAccPayables')} placeholder={basePlaceholders.payables} />
					<TextInput bind:value={defaultAccounts.privateOut} label={t('settings.datevAccPrivateOut')} placeholder={basePlaceholders.privateOut} />
					<TextInput bind:value={defaultAccounts.privateIn} label={t('settings.datevAccPrivateIn')} placeholder={basePlaceholders.privateIn} />
					<TextInput bind:value={defaultAccounts.clearing} label={t('settings.datevAccClearing')} placeholder={basePlaceholders.clearing} />
					<TextInput bind:value={defaultAccounts.expense} label={t('settings.datevAccExpense')} placeholder={basePlaceholders.expense} />
					<TextInput bind:value={defaultAccounts.revenue19} label={t('settings.datevAccRevenue19')} placeholder={basePlaceholders.revenue[19]} />
					<TextInput bind:value={defaultAccounts.revenue7} label={t('settings.datevAccRevenue7')} placeholder={basePlaceholders.revenue[7]} />
					<TextInput bind:value={defaultAccounts.revenue0} label={t('settings.datevAccRevenue0')} placeholder={basePlaceholders.revenue[0]} />
				</div>
			</div>
		</section>

		<SaveBar {saving} onsave={handleSaveSettings} />

		<!-- Bank booking rules (bank_booking_rules) -->
		<section class="card space-y-4 p-5" data-testid="bank-booking-rules-section">
			<SectionHead eyebrow="Bank-Import" title={t('settings.bankRulesTitle')} desc={t('settings.bankRulesDesc')} />

			<div class="grid gap-3 rounded-xl bg-zinc-50/70 p-3 ring-1 ring-zinc-900/5 md:grid-cols-6 dark:bg-zinc-800/40 dark:ring-white/10">
				<TextInput bind:value={newRule.priority} label={t('settings.bankRulePriority')} placeholder="10" />
				<div class="md:col-span-2">
					<TextInput bind:value={newRule.name} label={t('settings.bankRuleName')} placeholder="Miete (Pontarius)" />
				</div>
				<div class="md:col-span-2">
					<TextInput bind:value={newRule.partner_name_pattern} label={t('settings.bankRulePartner')} placeholder="Pontarius oder Amazon|AWS" />
				</div>
				<Select bind:value={newRule.partner_match_mode} label={t('settings.bankRuleMatchMode')} options={ruleMatchModeOptions} />

				<div class="md:col-span-2">
					<TextInput bind:value={newRule.partner_iban} label={t('settings.bankRuleIban')} placeholder="DE..." />
				</div>
				<div class="md:col-span-2">
					<TextInput bind:value={newRule.payment_reference_pattern} label={t('settings.bankRuleReference')} placeholder="Miete" />
				</div>
				<TextInput bind:value={newRule.transaction_type} label={t('settings.bankRuleTxType')} placeholder="Direct Debit" />
				<Select bind:value={newRule.direction} label={t('settings.bankRuleDirection')} options={ruleDirectionOptions} />

				<TextInput bind:value={newRule.contra_account} label={t('settings.bankRuleContraAccount')} placeholder="4210" list="datev-settings-accounts" />
				<TextInput bind:value={newRule.bu_key} label={t('settings.bankRuleBuKey')} placeholder="9" />
				<Select bind:value={newRule.customer_id} label={t('settings.bankRuleCustomer')} options={customerOptions} />
				<div class="md:col-span-2">
					<TextInput bind:value={newRule.booking_text_template} label={t('settings.bankRuleBookingText')} placeholder={'{partner} {reference}'} />
				</div>
				<div class="flex items-end">
					<button
						type="button"
						class="btn-primary w-full"
						disabled={busyRules || (!newRule.contra_account.trim() && !newRule.customer_id)}
						onclick={handleAddRule}
						data-testid="bank-rule-add-btn"
					>
						{t('settings.bankRuleAdd')}
					</button>
				</div>
			</div>

			{#if bookingRules.length === 0}
				<p class="py-4 text-center text-sm text-zinc-500 dark:text-zinc-400">{t('settings.bankRulesEmpty')}</p>
			{:else}
				<div class="overflow-x-auto">
					<table class="w-full text-left text-xs">
						<thead>
							<tr class="border-b border-zinc-200 text-[11px] uppercase tracking-wider text-zinc-500 dark:border-zinc-700 dark:text-zinc-400">
								<th class="px-2 py-2 font-medium">Prio</th>
								<th class="px-2 py-2 font-medium">{t('settings.bankRuleName')}</th>
								<th class="px-2 py-2 font-medium">Bedingungen</th>
								<th class="px-2 py-2 font-medium">{t('settings.bankRuleDirection')}</th>
								<th class="px-2 py-2 font-medium">{t('settings.bankRuleContraAccount')}</th>
								<th class="px-2 py-2 font-medium">BU</th>
								<th class="px-2 py-2 text-center font-medium">{t('settings.datevAccountActive')}</th>
								<th class="px-2 py-2 text-right font-medium">{t('common.action')}</th>
							</tr>
						</thead>
						<tbody>
							{#each bookingRules as rule (rule.id)}
								<tr
									data-testid="bank-booking-rule-row"
									class="border-b border-zinc-100 last:border-0 dark:border-zinc-700/50 {rule.active ? '' : 'opacity-50'}"
								>
									{#if editingRuleId === rule.id}
										<td class="px-2 py-1.5"><input bind:value={editRule.priority} aria-label={t('settings.bankRulePriority')} class="input-base input-valid w-14 px-2 py-1 text-xs tabular-nums" /></td>
										<td class="px-2 py-1.5"><input bind:value={editRule.name} aria-label={t('settings.bankRuleName')} class="input-base input-valid w-32 px-2 py-1 text-xs" /></td>
										<td class="space-y-1 px-2 py-1.5">
											<div class="flex gap-1">
												<input bind:value={editRule.partner_name_pattern} aria-label={t('settings.bankRulePartner')} placeholder="Partner" class="input-base input-valid w-32 px-2 py-1 text-xs" />
												<select bind:value={editRule.partner_match_mode} aria-label={t('settings.bankRuleMatchMode')} class="input-base input-valid px-1.5 py-1 text-xs">
													{#each ruleMatchModeOptions as opt}<option value={opt.value}>{opt.label}</option>{/each}
												</select>
											</div>
											<div class="flex gap-1">
												<input bind:value={editRule.payment_reference_pattern} aria-label={t('settings.bankRuleReference')} placeholder="Verwendungszweck" class="input-base input-valid w-28 px-2 py-1 text-xs" />
												<input bind:value={editRule.partner_iban} aria-label={t('settings.bankRuleIban')} placeholder="IBAN" class="input-base input-valid w-28 px-2 py-1 text-xs" />
												<input bind:value={editRule.transaction_type} aria-label={t('settings.bankRuleTxType')} placeholder="Typ" class="input-base input-valid w-24 px-2 py-1 text-xs" />
											</div>
											<input bind:value={editRule.booking_text_template} aria-label={t('settings.bankRuleBookingText')} placeholder="Buchungstext-Vorlage" class="input-base input-valid w-full px-2 py-1 text-xs" />
										</td>
										<td class="px-2 py-1.5">
											<select bind:value={editRule.direction} aria-label={t('settings.bankRuleDirection')} class="input-base input-valid px-2 py-1 text-xs">
												{#each ruleDirectionOptions as opt}<option value={opt.value}>{opt.label}</option>{/each}
											</select>
										</td>
										<td class="px-2 py-1.5"><input bind:value={editRule.contra_account} aria-label={t('settings.bankRuleContraAccount')} list="datev-settings-accounts" class="input-base input-valid w-20 px-2 py-1 text-xs font-mono tabular-nums" /></td>
										<td class="px-2 py-1.5"><input bind:value={editRule.bu_key} aria-label={t('settings.bankRuleBuKey')} class="input-base input-valid w-12 px-2 py-1 text-xs font-mono tabular-nums" /></td>
										<td class="px-2 py-1.5 text-center">
											<input type="checkbox" checked={editRule.active === 1} onchange={(e) => (editRule.active = e.currentTarget.checked ? 1 : 0)} aria-label={t('settings.datevAccountActive')} />
										</td>
										<td class="px-2 py-1.5 text-right whitespace-nowrap">
											<button type="button" class="btn-primary px-2 py-1 text-xs" disabled={busyRules} onclick={saveEditRule}>{t('common.save')}</button>
											<button type="button" class="btn-secondary ml-1 px-2 py-1 text-xs" onclick={() => (editingRuleId = null)}>{t('common.cancel')}</button>
										</td>
									{:else}
										<td class="px-2 py-2 font-mono tabular-nums text-zinc-500">{rule.priority}</td>
										<td class="px-2 py-2 font-medium text-zinc-900 dark:text-zinc-100">{rule.name || '—'}</td>
										<td class="max-w-[20rem] px-2 py-2 text-zinc-600 dark:text-zinc-300">
											<div class="flex flex-wrap gap-1">
												{#if rule.partner_name_pattern}
													<span class="badge badge-zinc">{rule.partner_match_mode === 'regex' ? 'Regex' : 'Partner'}: {rule.partner_name_pattern}</span>
												{/if}
												{#if rule.partner_iban}
													<span class="badge badge-zinc">IBAN: {rule.partner_iban}</span>
												{/if}
												{#if rule.payment_reference_pattern}
													<span class="badge badge-zinc">Ref: {rule.payment_reference_pattern}</span>
												{/if}
												{#if rule.transaction_type}
													<span class="badge badge-zinc">Typ: {rule.transaction_type}</span>
												{/if}
												{#if !rule.partner_name_pattern && !rule.partner_iban && !rule.payment_reference_pattern && !rule.transaction_type}
													<span class="text-zinc-400">Catch-all ({rule.direction})</span>
												{/if}
											</div>
											{#if rule.booking_text_template}
												<div class="mt-0.5 truncate text-[11px] text-zinc-400">Text: {rule.booking_text_template}</div>
											{/if}
										</td>
										<td class="px-2 py-2 text-zinc-600 dark:text-zinc-300">
											{rule.direction === 'in' ? t('settings.bankRuleDirIn') : rule.direction === 'out' ? t('settings.bankRuleDirOut') : t('settings.bankRuleDirAny')}
										</td>
										<td class="px-2 py-2 font-mono font-medium tabular-nums text-zinc-900 dark:text-zinc-100">{rule.contra_account || 'Kontakt'}</td>
										<td class="px-2 py-2 font-mono tabular-nums text-zinc-600 dark:text-zinc-300">{rule.bu_key || '—'}</td>
										<td class="px-2 py-2 text-center">
											<input type="checkbox" checked={rule.active === 1} onchange={() => toggleRuleActive(rule)} aria-label={t('settings.datevAccountActive')} disabled={busyRules} />
										</td>
										<td class="px-2 py-2 text-right whitespace-nowrap">
											<button type="button" class="btn-secondary px-2 py-1 text-xs" onclick={() => startEditRule(rule)}>{t('common.edit')}</button>
											<button type="button" class="btn-secondary ml-1 px-2 py-1 text-xs text-red-600 dark:text-red-400" disabled={busyRules} onclick={() => removeRule(rule.id)}>{t('common.delete')}</button>
										</td>
									{/if}
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{/if}
		</section>

		<!-- Kontenplan (datev_accounts) -->
		<section class="card space-y-4 p-5" data-testid="datev-accounts-section">
			<div class="flex flex-wrap items-start justify-between gap-3">
				<SectionHead eyebrow="DATEV" title={t('settings.datevAccountsTitle')} desc={t('settings.datevAccountsDesc')} />
				<div class="flex flex-wrap gap-2">
					<button type="button" class="btn-secondary text-xs" disabled={busyAccounts} onclick={handleLoadStandard}>
						{t('settings.datevAccountsLoadStandard')} (SKR{orgForm.datev_skr})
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
