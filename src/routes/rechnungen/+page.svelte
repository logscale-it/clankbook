<script lang="ts">
	import { listAllInvoices, type InvoiceWithCustomer } from '$lib/db/invoices';
	import { t, tp } from '$lib/i18n';
	import { publishContext } from '$lib/chat/context.svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { parsePager, totalPages, type PagerState } from '$lib/pager';
	import { isPlainKey } from '$lib/ui/shortcut';
	import StatusPill from '../../common/StatusPill.svelte';
	import SkeletonRows from '../../common/SkeletonRows.svelte';
	import EmptyState from '../../common/EmptyState.svelte';
	import Dialog from '../../common/Dialog.svelte';
	import { can, session } from '$lib/session.svelte';
	import { cloud, CloudError } from '$lib/cloud';
	import { listClients } from '$lib/db/customers';
	import { sendInvoiceMailServer } from '$lib/mail';
	import { toasts } from '$lib/ui/toasts.svelte';
	import { messageForUnknown } from '$lib/shared/errors';
	import { pendingDeletes } from './pending-deletes.svelte';

	const COLS = 'grid-template-columns: minmax(0,1.1fr) minmax(0,1.5fr) minmax(0,0.85fr) minmax(0,0.95fr) minmax(0,1.3fr)';

	let sendTarget = $state<InvoiceWithCustomer | null>(null);
	let sendOpen = $state(false);
	let sendTo = $state('');
	let sendBusy = $state(false);
	const isTrial = $derived(!!cloud() && !!session.company?.trialEndsAt);

	async function openQuickSend(inv: InvoiceWithCustomer) {
		if (!cloud() || inv.status === 'draft') {
			await goto(`/rechnungen/${inv.id}?send=1`);
			return;
		}
		sendTarget = inv;
		sendTo = '';
		sendOpen = true;
		try {
			const clients = await listClients(inv.company_id);
			const match = clients.find((c) => c.id === inv.customer_id);
			if (match?.email && !sendTo) sendTo = match.email;
		} catch {
			// user can still type the email manually
		}
	}

	async function confirmQuickSend() {
		if (!sendTarget || !sendTo.trim()) return;
		sendBusy = true;
		try {
			const to = sendTo.trim();
			const res = await sendInvoiceMailServer(sendTarget.id, { to });
			sendOpen = false;
			toasts.success(
				tp(res.channel === 'smtp' ? 'invoiceForm.mailSentViaSmtp' : 'invoiceForm.mailSentViaClankbook', { to: res.to })
			);
		} catch (e) {
			toasts.error(
				e instanceof CloudError && e.code === 'too_many_requests'
					? t('invoiceForm.mailLimit')
					: `${t('invoiceForm.mailFailed')}: ${messageForUnknown(e)}`
			);
		} finally {
			sendBusy = false;
		}
	}

	let invoices = $state<InvoiceWithCustomer[]>([]);
	let totalCount = $state(0);
	let loading = $state(true);

	const pager = $derived<PagerState>(parsePager(page.url.searchParams));
	const pageCount = $derived(totalPages(totalCount, pager.size));
	// Drafts deleted from the detail page stay hidden during their undo window.
	const visible = $derived(invoices.filter((i) => !pendingDeletes.has(i.id)));

	$effect(() => {
		// re-fetch when URL pager changes, or a deferred delete lands / is undone
		void pendingDeletes.size;
		loadInvoices(pager.page, pager.size);
	});

	async function loadInvoices(pageNum: number, size: number) {
		const offset = (pageNum - 1) * size;
		const result = await listAllInvoices({ limit: size, offset });
		invoices = result.rows;
		totalCount = result.totalCount;
		loading = false;
	}

	$effect(() => {
		if (loading) return;
		const eur = (c: number) => Math.round(c) / 100;
		const byStatus: Record<string, number> = {};
		for (const i of visible) byStatus[i.status] = (byStatus[i.status] ?? 0) + 1;
		return publishContext({
			page: 'rechnungen',
			title: t('nav.invoices'),
			facts: {
				totalRows: totalCount,
				pageNumber: pager.page,
				pageCount,
				pageSize: pager.size,
				shownRows: visible.length,
				pageGrossEur: eur(visible.reduce((s, i) => s + i.gross_cents, 0)),
				pageNetEur: eur(visible.reduce((s, i) => s + i.net_cents, 0)),
				countByStatus: byStatus,
				invoices: visible.slice(0, 15).map((i) => ({ number: i.invoice_number, customer: i.customer_name, issueDate: i.issue_date, dueDate: i.due_date, grossEur: eur(i.gross_cents), currency: i.currency, status: i.status }))
			}
		});
	});

	function gotoPage(target: number) {
		const params = new URLSearchParams(page.url.search);
		params.set('page', String(target));
		params.set('size', String(pager.size));
		goto(`?${params.toString()}`, { reset: false });
	}

	function formatDate(dateStr: string | null): string {
		if (!dateStr) return '—';
		const [y, m, d] = dateStr.split('-');
		return `${d}.${m}.${y}`;
	}

	function formatAmount(amount: number, currency: string): string {
		return new Intl.NumberFormat('de-DE', { style: 'currency', currency }).format(amount);
	}
</script>

<svelte:window
	onkeydown={(e) => {
		if (isPlainKey(e, 'n') && can('invoices', 'edit')) {
			e.preventDefault();
			goto('/rechnungen/neu');
		}
	}}
/>

<section class="space-y-4">
	<header class="flex items-start justify-between gap-4">
		<div>
			<h1 class="page-header">{t('invoices.title')}</h1>
			<p class="text-sm text-zinc-600 dark:text-zinc-300">{t('invoices.subtitle')}</p>
		</div>
		{#if can('invoices', 'edit')}
			<a href="/rechnungen/neu" class="btn-primary" title="{t('invoices.newTitle')} (N)">
				<svg class="-ml-1 h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.5"><path stroke-linecap="round" stroke-linejoin="round" d="M12 4.5v15m7.5-7.5h-15" /></svg>
				{t('invoices.newTitle')}
				<kbd class="kbd !border-white/25 !bg-white/15 !text-white/80">N</kbd>
			</a>
		{/if}
	</header>

	<!-- No overflow clip: the head sticks to <main> (the scroll container) and the status menu may overhang the card. -->
	<div class="table-card !overflow-visible">
		<div class="table-head rounded-t-[11px]" style={COLS}>
			<div class="truncate px-4 py-3">{t('invoices.invoiceNumber')}</div>
			<div class="truncate px-4 py-3">{t('invoices.customer')}</div>
			<div class="truncate px-4 py-3">{t('common.date')}</div>
			<div class="truncate px-4 py-3 text-right">{t('common.amount')}</div>
			<div class="truncate px-4 py-3">{t('common.status')}</div>
		</div>

		{#if loading}
			<SkeletonRows rows={6} cols={5} />
		{:else if visible.length === 0}
			<EmptyState
				title={t('invoices.empty')}
				hint={t('invoices.emptyHint')}
				actionLabel={can('invoices', 'edit') ? t('invoices.createFirst') : undefined}
				actionHref={can('invoices', 'edit') ? '/rechnungen/neu' : undefined}
			/>
		{:else}
			{#each visible as invoice (invoice.id)}
				<div data-testid="invoice-row" class="data-row group relative min-h-[52px] last:rounded-b-[11px] hover:bg-zinc-50 dark:hover:bg-zinc-700/30" style={COLS}>
					<!-- Stretched link: the whole row navigates; the status pill sits above it. -->
					<a
						href="/rechnungen/{invoice.id}"
						class="truncate px-4 py-2 text-[13px] tabular-nums text-zinc-900 outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-accent-500/40 dark:text-zinc-100"
					>
						{invoice.invoice_number || '—'}
					</a>
					<div class="min-w-0 px-4 py-2">
						<p class="truncate font-medium text-zinc-900 dark:text-zinc-100">{invoice.customer_name ?? '—'}</p>
						{#if invoice.due_date && invoice.status === 'sent'}
							<p class="truncate text-xs text-zinc-500 dark:text-zinc-400">{tp('invoices.dueOn', { date: formatDate(invoice.due_date) })}</p>
						{/if}
					</div>
					<div class="truncate px-4 py-2 text-[13px] tabular-nums text-zinc-500 dark:text-zinc-400">{formatDate(invoice.issue_date)}</div>
					<div class="truncate px-4 py-2 text-right text-[13px] font-medium tabular-nums">{formatAmount(invoice.gross_cents / 100, invoice.currency)}</div>
					<div class="flex items-center gap-2 px-4 py-2">
						<StatusPill {invoice} onchanged={() => loadInvoices(pager.page, pager.size)} />
						{#if can('invoices', 'edit') && (invoice.status === 'draft' || invoice.status === 'sent' || invoice.status === 'paid')}
							<button
								type="button"
								class="relative z-10 inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-zinc-500 transition hover:bg-zinc-200/60 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-700/70 dark:hover:text-zinc-100"
								title={invoice.status === 'draft' ? t('invoiceForm.issueAndSend') : t('invoiceForm.sendMail')}
								aria-label={invoice.status === 'draft' ? t('invoiceForm.issueAndSend') : t('invoiceForm.sendMail')}
								onclick={() => openQuickSend(invoice)}
							>
								<svg class="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.5"><path stroke-linecap="round" stroke-linejoin="round" d="M21.75 6.75v10.5a2.25 2.25 0 01-2.25 2.25h-15a2.25 2.25 0 01-2.25-2.25V6.75m19.5 0A2.25 2.25 0 0019.5 4.5h-15a2.25 2.25 0 00-2.25 2.25m19.5 0v.243a2.25 2.25 0 01-1.07 1.916l-7.5 4.615a2.25 2.25 0 01-2.36 0L3.32 8.91a2.25 2.25 0 01-1.07-1.916V6.75" /></svg>
								{t('invoiceForm.quickSend')}
							</button>
						{/if}
					</div>
				</div>
			{/each}
		{/if}
	</div>

	<Dialog bind:open={sendOpen} title={t('invoiceForm.mailTitle')} size="sm">
		<form
			id="quick-send-form"
			class="space-y-3"
			onsubmit={(e) => {
				e.preventDefault();
				confirmQuickSend();
			}}
		>
			{#if sendTarget}
				<p class="text-sm text-zinc-600 dark:text-zinc-300">
					<span class="font-medium tabular-nums">{sendTarget.invoice_number}</span>
					{#if sendTarget.customer_name} · {sendTarget.customer_name}{/if}
				</p>
			{/if}
			<label class="block space-y-1">
				<span class="label">{t('invoiceForm.mailTo')}</span>
				<input type="email" required bind:value={sendTo} placeholder="kunde@beispiel.de" class="input-base input-valid" />
			</label>
			<p class="text-xs text-zinc-500 dark:text-zinc-400">
				{t('invoiceForm.mailCloudNote')}
				{#if isTrial} {t('invoiceForm.mailTrialNote')}{/if}
			</p>
		</form>
		{#snippet footer()}
			<button type="button" class="btn-secondary" onclick={() => (sendOpen = false)}>{t('common.cancel')}</button>
			<button type="submit" form="quick-send-form" class="btn-primary" disabled={sendBusy || !sendTo.trim()}>
				{sendBusy ? t('invoiceForm.mailSending') : t('invoiceForm.mailSend')}
			</button>
		{/snippet}
	</Dialog>

	{#if !loading && totalCount > 0 && pageCount > 1}
		<nav class="flex items-center justify-end gap-1 text-sm" aria-label="Pagination">
			<button type="button" class="icon-btn" aria-label={t('common.pagerPrev')} disabled={pager.page <= 1} onclick={() => gotoPage(pager.page - 1)}>
				<svg class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.5"><path stroke-linecap="round" stroke-linejoin="round" d="M15.75 19.5L8.25 12l7.5-7.5" /></svg>
			</button>
			<span class="min-w-14 text-center text-xs tabular-nums text-zinc-500 dark:text-zinc-400">{pager.page} / {pageCount}</span>
			<button type="button" class="icon-btn" aria-label={t('common.pagerNext')} disabled={pager.page >= pageCount} onclick={() => gotoPage(pager.page + 1)}>
				<svg class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.5"><path stroke-linecap="round" stroke-linejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" /></svg>
			</button>
		</nav>
	{/if}
</section>
