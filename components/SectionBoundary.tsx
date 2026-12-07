"use client";

import { Component, type ReactNode } from "react";
import { LoadError } from "@/components/LoadError";

/**
 * Catches a failed section (MoySklad outage, timeout) so the rest of the page
 * still shows, with a Retry button in place of the broken part.
 */
export class SectionBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error(error);
  }

  render() {
    if (this.state.failed) return <LoadError compact onReset={() => this.setState({ failed: false })} />;
    return this.props.children;
  }
}
