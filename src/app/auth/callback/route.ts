import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { safeNextPath } from "@/lib/safe-next-path";
import { getPostSignInPath, syncUserProfileOnLogin } from "@/services/user-profile-service";

/**
 * Magic-link / OAuth return: exchanges the code for a session, then lands on
 * the page the user first asked for (`?next=`, same-origin only) or the default.
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  if (code) {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      try {
        const { data } = await supabase.auth.getUser();
        if (data.user) {
          await syncUserProfileOnLogin(supabase, data.user);
        }
      } catch (syncError) {
        console.error("Failed to sync user profile on login:", syncError);
      }
      const next = safeNextPath(searchParams.get("next"));
      return NextResponse.redirect(next ? `${origin}${next}` : getPostSignInPath(origin));
    }
  }
  return NextResponse.redirect(`${origin}/sign-in?error=callback`);
}
