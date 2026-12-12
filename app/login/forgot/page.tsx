import { Logo } from "@/components/brand/Logo";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Button } from "@/components/ui/Button";
import { requestPasswordReset } from "../actions";

export default async function ForgotPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ sent?: string; error?: string }>;
}) {
  const { sent, error } = await searchParams;

  return (
    <div className="min-h-screen flex flex-col">
      <div className="mx-auto w-full max-w-6xl px-6 py-6">
        <Logo />
      </div>

      <div className="flex flex-1 items-center justify-center px-6 py-12">
        <div className="w-full max-w-md">
          <div className="text-center">
            <p className="rw-eyebrow">Account</p>
            <h1 className="rw-display mt-3 text-3xl">Reset password</h1>
            <p className="mt-2 text-sm text-charcoal-400">
              We&apos;ll email a link if an account exists for that address.
            </p>
          </div>

          <form action={requestPasswordReset} className="rw-card mt-8 p-8 space-y-5">
            <div>
              <Label htmlFor="email">Email</Label>
              <Input id="email" name="email" type="email" required autoFocus />
            </div>

            {sent === "1" ? (
              <p className="rounded-md border border-gold-500/30 bg-gold-500/10 px-3 py-2 text-xs text-gold-300">
                If that email is on file, a reset link is on its way.
              </p>
            ) : null}
            {error ? (
              <p className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                {error}
              </p>
            ) : null}

            <Button type="submit" size="lg" className="w-full">
              Email reset link
            </Button>
          </form>

          <p className="mt-6 text-center text-xs text-charcoal-400">
            <a href="/login" className="rw-link">
              Back to sign in
            </a>
          </p>
        </div>
      </div>
    </div>
  );
}
