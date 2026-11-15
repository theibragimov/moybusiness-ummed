"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { LogOut, Users } from "lucide-react";
import { useLanguage } from "@/lib/i18n/context";
import { logoutAction } from "@/app/login/actions";
import type { CurrentUser } from "@/lib/session";

export function UserMenu({ user }: { user: CurrentUser }) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const initials = user.username.replace(/[^a-z0-9]/gi, "").slice(0, 2).toUpperCase() || "U";

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-label={user.username}
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-brand-400 to-brand-600 text-xs font-semibold text-white"
      >
        {initials}
      </button>
      {open && (
        <div className="absolute right-0 top-11 z-50 w-56 rounded-2xl bg-white p-2 shadow-card ring-1 ring-black/5">
          <div className="px-3 py-2">
            <p className="truncate text-sm font-semibold text-ink-900">{user.username}</p>
            {user.isAdmin && <p className="text-xs text-brand-500">{t.auth.admin}</p>}
          </div>
          {user.isAdmin && (
            <Link
              href="/admin"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm text-ink-700 hover:bg-surface"
            >
              <Users size={16} />
              {t.auth.users}
            </Link>
          )}
          <form action={logoutAction}>
            <button className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-sm text-red-600 hover:bg-red-50">
              <LogOut size={16} />
              {t.auth.logout}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
