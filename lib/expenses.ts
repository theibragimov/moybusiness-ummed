import "server-only";
import { entityHref, fetchAllRows, msGet, msPostJson, msPostFile } from "./moysklad";

interface NamedRow {
  id: string;
  name: string;
}

let moneyAccountsCache: NamedRow[] | null = null;
/** Bank/card accounts only — cash ("naqd") expenses don't reference a moneyaccount in MoySklad. */
export async function listMoneyAccounts(): Promise<NamedRow[]> {
  if (moneyAccountsCache) return moneyAccountsCache;
  moneyAccountsCache = await fetchAllRows<NamedRow>("entity/moneyaccount", {}, 200);
  return moneyAccountsCache;
}

let organizationCache: NamedRow | null = null;
export async function getDefaultOrganization(): Promise<NamedRow> {
  if (organizationCache) return organizationCache;
  const rows = await fetchAllRows<NamedRow>("entity/organization", {}, 50);
  const envId = process.env.MOYSKLAD_ORGANIZATION_ID;
  const row = (envId ? rows.find((r) => r.id === envId) : undefined) ?? rows[0];
  if (!row) throw new Error("MoySkladda tashkilot (organization) topilmadi");
  organizationCache = row;
  return row;
}

/** MoySklad's own counterparty name search — not a local fuzzy match. */
export async function searchCounterparties(name: string, limit = 5): Promise<NamedRow[]> {
  const res = await msGet<{ rows: NamedRow[] }>("entity/counterparty", { search: name, limit });
  return res.rows;
}

export function matchMoneyAccountByName(accounts: NamedRow[], guess: string): NamedRow | "ambiguous" | null {
  const g = guess.trim().toLowerCase();
  const exact = accounts.filter((a) => a.name.trim().toLowerCase() === g);
  if (exact.length === 1) return exact[0];
  const partial = accounts.filter((a) => a.name.toLowerCase().includes(g) || g.includes(a.name.toLowerCase()));
  if (partial.length === 1) return partial[0];
  if (partial.length > 1) return "ambiguous";
  return null;
}

export function isCashMention(guess: string): boolean {
  return /\bnaqd|kassa|cash\b/i.test(guess);
}

export interface ResolvedExpense {
  sumSom: number;
  account: { kind: "cash" } | { kind: "account"; id: string };
  counterpartyId?: string;
  comment: string;
}

/** Creates the cashout (naqd) or paymentout (karta/bank) document and attaches the receipt photo. */
export async function createExpenseDocument(
  expense: ResolvedExpense,
  attachment: { filename: string; bytes: Buffer; mime: string }
): Promise<{ id: string; type: "cashout" | "paymentout" }> {
  const org = await getDefaultOrganization();
  const type: "cashout" | "paymentout" = expense.account.kind === "cash" ? "cashout" : "paymentout";

  const body: Record<string, unknown> = {
    organization: { meta: { href: entityHref("organization", org.id), type: "organization", mediaType: "application/json" } },
    sum: Math.round(expense.sumSom * 100),
    comment: expense.comment,
  };
  if (expense.counterpartyId) {
    body.agent = {
      meta: { href: entityHref("counterparty", expense.counterpartyId), type: "counterparty", mediaType: "application/json" },
    };
  }
  if (expense.account.kind === "account") {
    body.moneyAccount = {
      meta: { href: entityHref("moneyaccount", expense.account.id), type: "moneyaccount", mediaType: "application/json" },
    };
  }

  const created = await msPostJson<{ id: string }>(`entity/${type}`, body);
  await msPostFile(`entity/${type}/${created.id}/files`, attachment.filename, attachment.bytes, attachment.mime);
  return { id: created.id, type };
}
