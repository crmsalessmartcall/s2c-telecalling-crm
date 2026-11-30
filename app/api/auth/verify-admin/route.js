import { NextResponse } from "next/server";
import { getServiceSupabase } from "@/lib/supabaseServer";

export const dynamic = "force-dynamic";

export async function POST(req) {
  try {
    const supabase = getServiceSupabase();
    const body = await req.json().catch(() => ({}));
    const email = String(body.email || "").trim().toLowerCase();

    if (!email) {
      return NextResponse.json({ error: "Email is required." }, { status: 400 });
    }

    const { data: profile, error: profErr } = await supabase
      .from("profiles")
      .select("id, email, role, is_active")
      .ilike("email", email)
      .maybeSingle();

    if (profErr || !profile) {
      return NextResponse.json({ error: "Account not found." }, { status: 404 });
    }

    const { data: authUserRes, error: getUserErr } =
      await supabase.auth.admin.getUserById(profile.id);

    if (getUserErr || !authUserRes?.user) {
      return NextResponse.json(
        { error: "Unable to check email verification status." },
        { status: 400 }
      );
    }

    const authUser = authUserRes.user;
    if (!authUser.email_confirmed_at) {
      return NextResponse.json(
        {
          verified: false,
          error:
            "Email is not verified yet. Please open the verification email in your inbox and click the link first.",
        },
        { status: 400 }
      );
    }

    if (!profile.is_active) {
      const { error: updErr } = await supabase
        .from("profiles")
        .update({ is_active: true })
        .eq("id", profile.id);

      if (updErr) {
        return NextResponse.json({ error: updErr.message }, { status: 400 });
      }
    }

    return NextResponse.json({
      verified: true,
      message: "Official email verified! Your 5-seat, 15-day trial workspace is now active.",
    });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Verification check failed." },
      { status: 500 }
    );
  }
}
