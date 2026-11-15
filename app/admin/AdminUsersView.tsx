"use client";

import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { useFormStatus } from "react-dom";
import { KeyRound, ShieldCheck, Trash2, UserPlus, Power } from "lucide-react";
import { useLanguage } from "@/lib/i18n/context";
import type { AppUser } from "@/lib/users";
import {
  addUserAction,
  deleteUserAction,
  resetPasswordAction,
  toggleUserAction,
  type AdminResult,
} from "./actions";

type T = ReturnType<typeof useLanguage>["t"];

function errorText(t: T, r: AdminResult | null): string | null {
  if (!r || r.ok) return null;
  return {
    exists: t.admin.errExists,
    username: t.admin.errUsername,
    password: t.admin.errPassword,
    adminName: t.admin.errAdminName,
    server: t.admin.errServer,
  }[r.error];
}

function fmtDate(iso: string | null, locale: string): string | null {
  if (!iso) return null;
  return new Date(iso).toLocaleString(locale === "ru" ? "ru-RU" : "uz-UZ", {
    timeZone: "Asia/Tashkent",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const inputCls =
  "w-full rounded-2xl bg-surface px-4 py-2.5 text-sm text-ink-900 outline-none placeholder:text-ink-400 focus:ring-2 focus:ring-brand-400";

function AddButton() {
  const { pending } = useFormStatus();
  const { t } = useLanguage();
  return (
    <button
      type="submit"
      disabled={pending}
      className="flex items-center justify-center gap-1.5 rounded-2xl bg-brand-500 px-5 py-2.5 text-sm font-semibold text-white shadow-soft hover:bg-brand-600 disabled:opacity-60"
    >
      <UserPlus size={16} />
      {t.admin.add}
    </button>
  );
}

function AddUserForm() {
  const { t } = useLanguage();
  const [state, action] = useActionState<AdminResult | null, FormData>(addUserAction, null);
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state?.ok) formRef.current?.reset();
  }, [state]);
  const err = errorText(t, state);

  return (
    <form ref={formRef} action={action} className="rounded-3xl bg-white p-5 shadow-card sm:p-6">
      <h2 className="text-base font-semibold text-ink-900">{t.admin.addTitle}</h2>
      <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
        <div>
          <input
            name="username"
            required
            autoComplete="off"
            autoCapitalize="none"
            placeholder={t.auth.username}
            className={inputCls}
          />
          <p className="mt-1 px-1 text-xs text-ink-400">{t.admin.usernameHint}</p>
        </div>
        <div>
          <input
            name="password"
            type="text"
            required
            minLength={8}
            autoComplete="new-password"
            placeholder={t.auth.password}
            className={inputCls}
          />
          <p className="mt-1 px-1 text-xs text-ink-400">{t.admin.passwordHint}</p>
        </div>
        <div>
          <AddButton />
        </div>
      </div>
      {err && <p className="mt-2 text-sm font-medium text-red-600">{err}</p>}
      {state?.ok && <p className="mt-2 text-sm font-medium text-emerald-600">{t.admin.saved}</p>}
    </form>
  );
}

function UserRow({ user }: { user: AppUser }) {
  const { t, locale } = useLanguage();
  const [pending, start] = useTransition();
  const [resetOpen, setResetOpen] = useState(false);
  const [newPass, setNewPass] = useState("");
  const [result, setResult] = useState<AdminResult | null>(null);

  const btn =
    "flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50";

  return (
    <li className="py-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate font-semibold text-ink-900">{user.username}</span>
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                user.active ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-600"
              }`}
            >
              {user.active ? t.admin.active : t.admin.disabled}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-ink-400">
            {t.admin.lastLogin}: {fmtDate(user.last_login_at, locale) ?? t.admin.never} · {t.admin.created}:{" "}
            {fmtDate(user.created_at, locale)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            disabled={pending}
            onClick={() => start(() => toggleUserAction(user.id, !user.active))}
            className={`${btn} ${
              user.active ? "bg-amber-50 text-amber-700 hover:bg-amber-100" : "bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
            }`}
          >
            <Power size={14} />
            {user.active ? t.admin.disable : t.admin.enable}
          </button>
          <button
            disabled={pending}
            onClick={() => {
              setResetOpen((o) => !o);
              setResult(null);
            }}
            className={`${btn} bg-surface text-ink-700 hover:bg-slate-200`}
          >
            <KeyRound size={14} />
            {t.admin.resetPassword}
          </button>
          <button
            disabled={pending}
            onClick={() => {
              if (confirm(`${t.admin.confirmDelete}\n\n${user.username}`)) start(() => deleteUserAction(user.id));
            }}
            className={`${btn} bg-red-50 text-red-600 hover:bg-red-100`}
          >
            <Trash2 size={14} />
            {t.admin.delete}
          </button>
        </div>
      </div>

      {resetOpen && (
        <form
          className="mt-3 flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            start(async () => {
              const r = await resetPasswordAction(user.id, newPass);
              setResult(r);
              if (r.ok) {
                setNewPass("");
                setResetOpen(false);
              }
            });
          }}
        >
          <input
            value={newPass}
            onChange={(e) => setNewPass(e.target.value)}
            minLength={8}
            required
            autoComplete="new-password"
            placeholder={t.admin.newPassword}
            className={`${inputCls} max-w-xs`}
          />
          <button disabled={pending} className={`${btn} bg-brand-500 text-white hover:bg-brand-600`}>
            {t.admin.save}
          </button>
          <button type="button" onClick={() => setResetOpen(false)} className={`${btn} text-ink-500 hover:text-ink-900`}>
            {t.admin.cancel}
          </button>
        </form>
      )}
      {result && !result.ok && <p className="mt-2 text-sm font-medium text-red-600">{errorText(t, result)}</p>}
      {result?.ok && <p className="mt-2 text-sm font-medium text-emerald-600">{t.admin.saved}</p>}
    </li>
  );
}

export function AdminUsersView({
  adminName,
  users,
  loadError,
}: {
  adminName: string;
  users: AppUser[];
  loadError: string | null;
}) {
  const { t } = useLanguage();
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-ink-900">{t.admin.title}</h1>
        <p className="mt-1 text-sm text-ink-500">{t.admin.subtitle}</p>
      </div>

      <AddUserForm />

      <div className="rounded-3xl bg-white p-5 shadow-card sm:p-6">
        <div className="flex items-center gap-3 rounded-2xl bg-brand-50 px-4 py-3">
          <ShieldCheck size={18} className="text-brand-600" />
          <div>
            <p className="font-semibold text-ink-900">{adminName}</p>
            <p className="text-xs text-ink-500">{t.admin.mainAdmin}</p>
          </div>
        </div>

        {loadError ? (
          <p className="mt-4 text-sm text-red-600">
            {t.admin.errServer}: {loadError}
          </p>
        ) : users.length === 0 ? (
          <p className="mt-4 text-sm text-ink-400">{t.admin.empty}</p>
        ) : (
          <ul className="mt-2 divide-y divide-slate-100">
            {users.map((u) => (
              <UserRow key={u.id} user={u} />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
