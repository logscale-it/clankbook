<script lang="ts">
	import { goto } from '$app/navigation';
	import InvoiceForm, { type SaveData } from '../../../common/InvoiceForm.svelte';
	import { createInvoice, createInvoiceFromTimeEntries, updateInvoice, syncInvoiceItems } from '$lib/db/invoices';
	import { listCustomers } from '$lib/db/customers';
	import { listProjects } from '$lib/db/projects';
	import type { Customer, Project } from '$lib/db/types';
	import { withTransaction } from '$lib/db/connection';
	import { getInvoiceSettings, saveInvoiceSettings } from '$lib/db/settings';
	import { snapshotInvoice, createRecurring } from '$lib/db/recurring';
	import { advance } from '$lib/recurrence';
	import { t } from '$lib/i18n';
	import { cloud } from '$lib/cloud';

	let lastCreatedInvoiceId = $state<number | null>(null);
	let recurring = $state(false);
	let recurringAutoSend = $state(false);
	let recurringSendTo = $state('');

	// Cloud: draft from approved time entries (server picks and prices them).
	let customers = $state<Customer[]>([]);
	let projects = $state<Project[]>([]);
	let teCustomer = $state('');
	let teProject = $state('');
	let teFrom = $state('');
	let teTo = $state('');
	let teBusy = $state(false);
	let teError = $state('');
	const teProjects = $derived(projects.filter((p) => String(p.customer_id) === teCustomer));

	$effect(() => {
		if (!cloud()) return;
		// Cloud lists ignore the company id (the session's company is used).
		listCustomers(0).then((c) => (customers = c));
		listProjects(0).then((p) => (projects = p));
	});

	async function fromTimeEntries() {
		teBusy = true;
		teError = '';
		try {
			const id = await createInvoiceFromTimeEntries({
				customer_id: Number(teCustomer),
				project_id: teProject ? Number(teProject) : null,
				from: teFrom,
				to: teTo
			});
			await goto(`/rechnungen/${id}`);
		} catch (e) {
			teError =
				(e as { code?: string }).code === 'no_entries'
					? t('fromTime.noEntries')
					: String((e as Error).message ?? e);
		} finally {
			teBusy = false;
		}
	}

	async function handleSave(data: SaveData, sendAfter = false) {
		const items = data.items.map((item, i) => {
			const quantity = parseFloat(item.quantity) || 0;
			const unitPriceNet = parseFloat(item.unit_price_net) || 0;
			return {
				position: i + 1,
				description: item.description,
				quantity,
				unit: 'Stk',
				unit_price_net_cents: Math.round(unitPriceNet * 100),
				tax_rate: parseFloat(item.tax_rate) || 0,
				line_total_net_cents: Math.round(quantity * unitPriceNet * 100)
			};
		});
		const save = async () => {
			// DAT-1.d: convert float totals to integer cents at the DB boundary.
			const id = await createInvoice({
				company_id: data.company.id,
				customer_id: data.customerId,
				project_id: null,
				invoice_number: data.invoiceNumber,
				status: 'draft',
				issue_date: data.issueDate,
				due_date: data.dueDate || null,
				service_period_start: data.servicePeriodStart || null,
				service_period_end: data.servicePeriodEnd || null,
				buyer_reference: data.buyerReference || null,
				currency: data.currency,
				net_cents: Math.round(data.subtotal * 100),
				tax_cents: Math.round(data.taxTotal * 100),
				gross_cents: Math.round(data.grossTotal * 100),
				issuer_name: data.company.legal_name || data.company.name,
				issuer_tax_number: data.company.tax_number || null,
				issuer_vat_id: data.company.vat_id || null,
				issuer_bank_account_holder: data.company.bank_account_holder || null,
				issuer_bank_iban: data.company.bank_iban || null,
				issuer_bank_bic: data.company.bank_bic || null,
				issuer_bank_name: data.company.bank_name || null,
				issuer_street: data.company.street,
				issuer_postal_code: data.company.postal_code,
				issuer_city: data.company.city,
				issuer_country_code: data.company.country_code,
				recipient_name: data.customer?.name ?? '',
				recipient_street: data.customer?.street ?? null,
				recipient_postal_code: data.customer?.postal_code ?? null,
				recipient_city: data.customer?.city ?? null,
				recipient_country_code: data.customer?.country_code ?? null,
				notes: data.notes || null,
				s3_key: null,
				language: data.language || 'de',
				legal_country_code: data.legalCountry || 'DE',
				delivery_date: data.issueDate,
				due_surcharge: data.dueSurcharge
			});

			await syncInvoiceItems(id, items);
			return id;
		};
		// Cloud: a draft (POST) plus its items (PATCH); the server keeps totals,
		// assigns the number on issue and bumps the incrementor itself.
		// ponytail: two requests, a failed item save leaves an empty (deletable) draft.
		const invoiceId = cloud() ? await save() : await withTransaction(save);

		if (!cloud()) {
			const settings = await getInvoiceSettings();
			await saveInvoiceSettings({
				...settings,
				invoice_number_incrementor: settings.invoice_number_incrementor + 1
			});
		}

		// Recurring: snapshot this invoice and schedule the next copy one month
		// out on the same day. The boot generator (see +layout) materialises it.
		if (recurring) {
			const snap = await snapshotInvoice(invoiceId);
			await createRecurring({
				company_id: data.company.id,
				kind: 'invoice',
				label: snap.label,
				frequency: 'monthly',
				interval_count: 1,
				next_run_date: advance(data.issueDate, 'monthly', 1),
				end_date: null,
				auto_send: recurringAutoSend ? 1 : 0,
				send_to: recurringAutoSend && recurringSendTo.trim() ? recurringSendTo.trim() : null,
				payload: snap.payload
			});
		}

		lastCreatedInvoiceId = invoiceId;
		await goto(sendAfter ? `/rechnungen/${invoiceId}?send=1` : '/rechnungen');
	}
</script>

<section class="space-y-6">
	<header class="space-y-1.5">
		<a href="/rechnungen" class="inline-flex items-center gap-1 text-xs font-medium text-zinc-500 transition hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-100">
			<svg class="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.5"><path stroke-linecap="round" stroke-linejoin="round" d="M15.75 19.5L8.25 12l7.5-7.5" /></svg>
			{t('invoices.title')}
		</a>
		<h1 class="page-header">{t('invoices.newTitle')}</h1>
		<p class="text-sm text-zinc-600 dark:text-zinc-300">{t('invoices.newSubtitle')}</p>
	</header>

	{#if cloud()}
		<details class="card space-y-3">
			<summary class="cursor-pointer text-sm font-medium marker:text-zinc-400">{t('fromTime.title')}</summary>
			<p class="text-xs text-zinc-500 dark:text-zinc-400">
				{t('fromTime.intro')}
			</p>
			<div class="grid gap-3 md:grid-cols-4">
				<label class="text-sm">
					<span class="label">{t('fromTime.customer')}</span>
					<select bind:value={teCustomer} onchange={() => (teProject = '')} class="input-base">
						<option value="">{t('fromTime.chooseCustomer')}</option>
						{#each customers as c (c.id)}<option value={String(c.id)}>{c.name}</option>{/each}
					</select>
				</label>
				<label class="text-sm">
					<span class="label">{t('fromTime.project')}</span>
					<select bind:value={teProject} class="input-base" disabled={!teCustomer}>
						<option value="">{t('fromTime.allProjects')}</option>
						{#each teProjects as p (p.id)}<option value={String(p.id)}>{p.name}</option>{/each}
					</select>
				</label>
				<label class="text-sm">
					<span class="label">{t('fromTime.from')}</span>
					<input type="date" bind:value={teFrom} class="input-base" />
				</label>
				<label class="text-sm">
					<span class="label">{t('fromTime.to')}</span>
					<input type="date" bind:value={teTo} class="input-base" />
				</label>
			</div>
			{#if teError}<p class="text-sm text-red-600 dark:text-red-400">{teError}</p>{/if}
			<div class="flex justify-end">
				<button type="button" class="btn-primary" onclick={fromTimeEntries} disabled={teBusy || !teCustomer}>
					{teBusy ? t('fromTime.creating') : t('fromTime.create')}
				</button>
			</div>
		</details>
	{/if}

	<div class="space-y-2.5">
		<label class="flex w-fit items-center gap-2 text-sm text-zinc-700 dark:text-zinc-200">
			<input type="checkbox" bind:checked={recurring} class="h-4 w-4 rounded border-zinc-300 accent-accent-600" />
			{t('common.recurringMonthly')}
		</label>
		{#if recurring}
			<div class="ml-6 space-y-2 rounded-lg border border-zinc-200/80 bg-zinc-50/70 p-3 dark:border-zinc-700/70 dark:bg-zinc-900/40">
				<label class="flex w-fit cursor-pointer items-center gap-2 text-sm text-zinc-800 dark:text-zinc-200">
					<input type="checkbox" bind:checked={recurringAutoSend} class="h-4 w-4 rounded border-zinc-300 accent-accent-600" />
					{t('recurring.autoSend')}
				</label>
				{#if recurringAutoSend}
					<div class="max-w-sm space-y-1">
						<label for="recurring-send-to" class="label">{t('recurring.sendToOverride')}</label>
						<input
							id="recurring-send-to"
							type="email"
							bind:value={recurringSendTo}
							placeholder={t('recurring.sendToPlaceholder')}
							class="input-base input-valid"
						/>
					</div>
					<p class="text-xs text-zinc-500 dark:text-zinc-400">
						{cloud() ? t('recurring.autoSendHintCloud') : t('recurring.autoSendHintLocal')}
					</p>
				{/if}
			</div>
		{/if}
	</div>

	<InvoiceForm
		mode="create"
		onSave={(data) => handleSave(data, false)}
		onSaveAndSend={(data) => handleSave(data, true)}
		onS3KeyUpdate={(key) => {
			if (lastCreatedInvoiceId) {
				updateInvoice(lastCreatedInvoiceId, { s3_key: key });
			}
		}}
	/>
</section>
