"use client";

import { useEffect } from "react";
import { LoadError } from "@/components/LoadError";

export default function YearlyError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return <LoadError onReset={reset} />;
}
