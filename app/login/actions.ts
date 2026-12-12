"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { canEnterAdmin } from "@/lib/ops/roles";
import { createClient } from "@/lib/supabase/server";

function safeNext(value: string, fallback: string): string {
  if (value.startsWith("/") && !value.startsWith("//") && !value.includes("\\")) {
    return value;
  }
  return fallback;
}

export async function signIn(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const redirectTo = safeNext(String(formData.get("redirect") ?? ""), "");

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });

  if (error) {
    redirect(`/login?error=${encodeURIComponent(error.message)}`);
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  let target = redirectTo || "/portal";
  if (user) {
    const { data: profile } = await supabase
      .from("profiles")
      .select("role")
      .eq("id", user.id)
      .single<{ role: string }>();
    if (canEnterAdmin(profile?.role) && !redirectTo) target = "/admin";
  }

  revalidatePath("/", "layout");
  redirect(target);
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Always redirects to the same confirmation, whether or not the email
 * belongs to an account, so the form cannot be used to enumerate users.
 */
export async function requestPasswordReset(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim();
  if (EMAIL_RE.test(email)) {
    const supabase = await createClient();
    const origin = (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(
      /\/$/,
      "",
    );
    await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${origin}/auth/callback?next=/login/update-password`,
    });
  }
  redirect("/login/forgot?sent=1");
}

export async function updatePassword(formData: FormData) {
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm") ?? "");
  if (password.length < 8) {
    redirect(
      `/login/update-password?error=${encodeURIComponent("Use at least 8 characters.")}`,
    );
  }
  if (password !== confirm) {
    redirect(
      `/login/update-password?error=${encodeURIComponent("Passwords do not match.")}`,
    );
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    redirect(
      `/login/forgot?error=${encodeURIComponent("That reset link has expired. Request a new one.")}`,
    );
  }

  const { error } = await supabase.auth.updateUser({ password });
  if (error) {
    redirect(`/login/update-password?error=${encodeURIComponent(error.message)}`);
  }
  redirect("/login?reset=1");
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
