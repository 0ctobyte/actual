import { createHmac } from 'node:crypto';

import express from 'express';

import { handleError } from '#app-gocardless/util/handle-error';
import { SecretName, secretsService } from '#services/secrets-service';
import {
  requestLoggerMiddleware,
  validateSessionMiddleware,
} from '#util/middlewares';
import { validateGlobalBankSyncSession } from '#util/validate-budget-session';

// The legacy /api/v1 prefix is deprecated; the SDK signs and calls the bare path.
const SNAPTRADE_API = 'https://api.snaptrade.com';

export type SnapTradeAccount = {
  id: string;
  kind?: string;
  display_name?: string;
  name?: string;
  status?: string;
  raw_type?: string;
  institution_name?: string;
  institution_id?: string;
  connection_id?: string;
  net_value?: { amount: number | null; currency: string | null } | null;
};

export type SnapTradeTransaction = {
  transaction_id: string;
  type?: string | null;
  date: string;
  description?: string | null;
  amount: string | number | null;
  priced_in?: { kind?: string; code?: string } | null;
};

type SnapTradeTransactionsPage = {
  data: SnapTradeTransaction[];
  pagination?: { offset: number; limit: number; total: number };
};

type Credentials = { clientId: string; consumerKey: string };

const app = express();
export { app as handlers };
app.use(express.json());
app.use(requestLoggerMiddleware);
// SECURITY NOTE: see app-akahu.ts — global bank-sync credentials set by an
// admin may be used by every signed-in user on the server.
const bankSync = express.Router();
bankSync.use(validateGlobalBankSyncSession);
app.use(bankSync);
app.use(validateSessionMiddleware);

function getCredentials(): Credentials | null {
  const clientId = secretsService.get(SecretName.snaptrade_clientId);
  const consumerKey = secretsService.get(SecretName.snaptrade_consumerKey);
  if (!clientId || !consumerKey) {
    return null;
  }
  return { clientId, consumerKey };
}

bankSync.post(
  '/status',
  handleError(async (_req, res) => {
    res.send({
      status: 'ok',
      data: { configured: getCredentials() != null },
    });
  }),
);

app.post(
  '/accounts',
  handleError(async (_req, res) => {
    const credentials = getCredentials();
    if (!credentials) {
      res.send({
        status: 'ok',
        data: { error: 'Missing SnapTrade client ID or consumer key' },
      });
      return;
    }

    try {
      const accounts = (await listAccounts(credentials)).filter(
        account => account.status !== 'closed',
      );
      res.send({
        status: 'ok',
        data: {
          accounts: accounts.map(account => ({
            account_id: account.id,
            name: getAccountName(account),
            institution: account.institution_name ?? 'SnapTrade',
            orgId: account.institution_id ?? account.connection_id,
            balance: getAccountBalance(account) ?? 0,
          })),
        },
      });
    } catch (error) {
      res.send({ status: 'error', data: { error: errorMessage(error) } });
    }
  }),
);

bankSync.post(
  '/transactions',
  handleError(async (req, res) => {
    const { accountId, startDate } = req.body || {};

    if (!accountId || !startDate) {
      res.send({
        status: 'error',
        data: { error: 'accountId and startDate are required' },
      });
      return;
    }

    const credentials = getCredentials();
    if (!credentials) {
      res.send({
        status: 'ok',
        data: { error: 'Missing SnapTrade client ID or consumer key' },
      });
      return;
    }

    try {
      const accounts = await listAccounts(credentials);
      const account = accounts.find(acct => acct.id === accountId);
      if (!account) {
        res.send({ status: 'error', data: { error: 'Account not found' } });
        return;
      }

      const since = toDateOnly(startDate);
      const raw = await listTransactions(
        credentials,
        accountId,
        // Transactions carry UTC timestamps; ask for one extra day so the
        // ones that fall on `since` in local time are not cut off.
        shiftDate(since, -1),
      );

      const currency = account.net_value?.currency ?? 'CAD';
      const booked = dropRepeatedTransactions(raw)
        .map(trans => normalizeTransaction(trans, currency))
        .filter(trans => trans.date >= since)
        .sort((a, b) => b.sortOrder - a.sortOrder);

      const balance = getAccountBalance(account);
      const balances =
        balance == null
          ? []
          : [
              {
                balanceAmount: { amount: balance, currency },
                balanceType: 'expected',
                referenceDate: formatLocalDate(new Date()),
              },
            ];

      res.send({
        status: 'ok',
        data: {
          balances,
          startingBalance: balance == null ? null : Math.round(balance * 100),
          transactions: { all: booked, booked, pending: [] },
        },
      });
    } catch (error) {
      res.send({
        status: 'error',
        data: {
          error: 'Failed to fetch transactions: ' + errorMessage(error),
        },
      });
    }
  }),
);

export function signRequest(
  consumerKey: string,
  path: string,
  query: string,
  content: unknown = null,
): string {
  // SnapTrade signs the JSON of {content, path, query} with keys in sorted
  // order, using the URI-encoded consumer key as the HMAC-SHA256 secret.
  const message = JSON.stringify({ content, path, query });
  return createHmac('sha256', encodeURI(consumerKey))
    .update(message)
    .digest('base64');
}

async function snapTradeGet<T>(
  credentials: Credentials,
  path: string,
  params: Record<string, string | number> = {},
): Promise<T> {
  const search = new URLSearchParams({ clientId: credentials.clientId });
  for (const [key, value] of Object.entries(params)) {
    search.set(key, String(value));
  }
  search.set('timestamp', String(Math.round(Date.now() / 1000)));
  const query = search.toString();

  const signature = signRequest(credentials.consumerKey, path, query);

  for (let attempt = 0; ; attempt++) {
    const response = await fetch(`${SNAPTRADE_API}${path}?${query}`, {
      headers: { Signature: signature, Accept: 'application/json' },
    });

    if (response.status === 429 && attempt < 3) {
      const retryAfter = Number(response.headers.get('retry-after')) || 5;
      await new Promise(resolve => setTimeout(resolve, retryAfter * 1000));
      continue;
    }

    if (!response.ok) {
      const body = await response.text();
      throw new Error(
        `SnapTrade responded ${response.status}: ${body.slice(0, 300)}`,
      );
    }

    return (await response.json()) as T;
  }
}

async function listAccounts(
  credentials: Credentials,
): Promise<SnapTradeAccount[]> {
  const body = await snapTradeGet<
    | { accounts?: SnapTradeAccount[]; results?: SnapTradeAccount[] }
    | SnapTradeAccount[]
  >(credentials, '/accounts/all');
  if (Array.isArray(body)) {
    return body;
  }
  return body.accounts ?? body.results ?? [];
}

async function listTransactions(
  credentials: Credentials,
  accountId: string,
  startDate: string,
): Promise<SnapTradeTransaction[]> {
  const limit = 1000;
  const transactions: SnapTradeTransaction[] = [];
  for (let offset = 0; ; offset += limit) {
    const page = await snapTradeGet<SnapTradeTransactionsPage>(
      credentials,
      `/accounts/${encodeURIComponent(accountId)}/transactions`,
      {
        startDate,
        endDate: shiftDate(formatLocalDate(new Date()), 1),
        offset,
        limit,
      },
    );
    transactions.push(...page.data);
    const total = page.pagination?.total ?? 0;
    if (page.data.length < limit || offset + limit >= total) {
      return transactions;
    }
  }
}

function getAccountName(account: SnapTradeAccount): string {
  return account.display_name || account.name || account.id;
}

function getAccountBalance(account: SnapTradeAccount): number | null {
  // SnapTrade reports Wealthsimple credit cards with a zero net value, which
  // is not their real balance. Leave the balance unknown rather than wrong.
  if (account.kind === 'line_of_credit') {
    return null;
  }
  const amount = account.net_value?.amount;
  return typeof amount === 'number' ? amount : null;
}

// SnapTrade reports these Wealthsimple chequing activities as positive
// amounts although the money leaves the account: card and Affirm purchases
// (SPEND) and payments to the Wealthsimple credit card (CREDIT_CARD_PAYMENT).
const OUTFLOW_TYPES = new Set(['SPEND', 'CREDIT_CARD_PAYMENT']);

// SnapTrade sometimes sends one card purchase as two rows that differ only in
// their id. Keep the row with the lowest id so the choice is the same on
// every sync.
export function dropRepeatedTransactions(
  transactions: SnapTradeTransaction[],
): SnapTradeTransaction[] {
  const kept = new Map<string, SnapTradeTransaction>();
  for (const trans of transactions) {
    const key = JSON.stringify([
      trans.type ?? '',
      trans.date,
      Number(trans.amount ?? 0),
      trans.description ?? '',
      trans.priced_in?.code ?? '',
    ]);
    const other = kept.get(key);
    if (!other || trans.transaction_id < other.transaction_id) {
      kept.set(key, trans);
    }
  }
  return [...kept.values()];
}

export function normalizeTransaction(
  trans: SnapTradeTransaction,
  defaultCurrency: string,
) {
  const timestamp = new Date(trans.date);
  const reported = Math.round(Number(trans.amount ?? 0) * 100) / 100;
  const amount = OUTFLOW_TYPES.has(trans.type ?? '')
    ? -Math.abs(reported)
    : reported;
  const description = (trans.description ?? '').trim();
  const payeeName = getPayeeName(description, trans.type ?? '');

  return {
    booked: true,
    date: formatLocalDate(timestamp),
    payeeName,
    notes: description,
    transactionId: trans.transaction_id,
    sortOrder: timestamp.getTime(),
    transactionAmount: {
      amount,
      currency: trans.priced_in?.code ?? defaultCurrency,
    },
  };
}

export function getPayeeName(description: string, type: string): string {
  // "CREDIT_CARD PURCHASE: Dairy Queen #26985" -> "Dairy Queen #26985"
  const prefixed = /^[A-Z_]+(?: [A-Z_]+)*:\s*(.+)$/.exec(description);
  if (prefixed) {
    return prefixed[1].trim();
  }
  // "Deposit of $3856.97" -> "Deposit", so rules can match the payee
  const amountOnly = /^(Deposit|Withdrawal) of \$[\d,.]+$/i.exec(description);
  if (amountOnly) {
    return amountOnly[1];
  }
  if (description && description !== type) {
    return description;
  }
  // Bare type codes such as INTERNAL_CASH_TRANSFER_OUT
  const words = (type || description).toLowerCase().replace(/_/g, ' ').trim();
  return words ? words[0].toUpperCase() + words.slice(1) : '';
}

function toDateOnly(value: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? value
    : formatLocalDate(new Date(value));
}

function shiftDate(date: string, days: number): string {
  const shifted = new Date(`${date}T12:00:00Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
}

// The server's own time zone (the TZ environment variable) decides which day
// a transaction falls on.
const localDateFormat = new Intl.DateTimeFormat('en-US', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function formatLocalDate(date: Date): string {
  const parts = Object.fromEntries(
    localDateFormat.formatToParts(date).map(part => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message
    ? error.message
    : String(error);
}
