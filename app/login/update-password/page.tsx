import { Logo } from "@/components/brand/Logo";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Button } from "@/components/ui/Button";
import { updatePassword } from "../actions";

export default async function UpdatePasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;

  return (
    <div className="min-h-screen flex flex-col">
      <div className="mx-auto w-full max-w-6xl px-6 py-6">
        <Logo />
      </div>

      <div className="flex flex-1 items-center justify-center px-6 py-12">
        <div className="w-full max-w-md">
          <div className="text-center">
            <p className="rw-eyebrow">Account</p>
            <h1 className="rw-display mt-3 text-3xl">Choose a new password</h1>
            <p className="mt-2 text-sm text-charcoal-400">
              At least 8 characters. You&apos;ll sign in again afterward.
            </p>
          </div>

          <form action={updatePassword} className="rw-card mt-8 p-8 space-y-5">
            <div>
              <Label htmlFor="password">New password</Label>
              <Input
                id="password"
                name="password"
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
                autoFocus
              />
            </div>
            <div>
              <Label htmlFor="confirm">Confirm password</Label>
              <Input
                id="confirm"
                name="confirm"
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
              />
            </div>

            {error ? (
              <p className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                {error}
              </p>
            ) : null}

            <Button type="submit" size="lg" className="w-full">
              Update password
            </Button>
          </form>
        </div>
      </div>
    </div>
  );
}
