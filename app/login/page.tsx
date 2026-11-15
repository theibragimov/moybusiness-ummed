import { LoginForm } from "./LoginForm";

export const metadata = { title: "Kirish — UMMED Analytics" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  return <LoginForm next={typeof next === "string" ? next : "/"} />;
}
