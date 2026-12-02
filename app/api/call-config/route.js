export async function DELETE(req) {
  try {
    const supabase = getSupabaseServer();
    if (!supabase) {
      return NextResponse.json(
        { error: "Supabase server client not configured." },
        { status: 500 }
      );
    }

    const { searchParams } = new URL(req.url);
    let body = {};
    try {
      body = await req.json();
    } catch {
      body = {};
    }

    const kind = body?.kind || body?.type || searchParams.get("kind") || "disposition";
    const id = String(body?.id || searchParams.get("id") || "").trim();

    if (!id) {
      return NextResponse.json({ error: "Record id is required to delete." }, { status: 400 });
    }

    if (!isUuid(id)) {
      return NextResponse.json({ ok: true, deleted_id: id, local_only: true });
    }

    const table =
      kind === "form"
        ? "campaign_forms"
        : kind === "call_field" || kind === "field"
        ? "call_fields"
        : "dispositions";

    const { error } = await supabase.from(table).delete().eq("id", id);
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    return NextResponse.json({ ok: true, deleted_id: id });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to delete call configuration." },
      { status: 500 }
    );
  }
}
