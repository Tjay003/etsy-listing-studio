import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getPostSignInPath, syncUserProfileOnLogin } from "@/services/user-profile-service";

/** Magic-link / OAuth return: exchanges the code for a session, then lands in the app. */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  if (code) {
    const supabase = createSupabaseServerClient();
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
      return NextResponse.redirect(getPostSignInPath(origin));
    }
  }
  return NextResponse.redirect(`${origin}/sign-in?error=callback`);
}
