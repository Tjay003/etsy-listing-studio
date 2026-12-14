import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getActiveContext } from "@/services/workspace-service";
import { cookies } from "next/headers";
import { ACTIVE_SHOP_COOKIE } from "@/lib/app-session";

// Returns the Operator's Supabase tokens to the extension's studio-bridge,
// which calls it same-origin. No CORS headers, by design: no other site may
// read this response.
const NO_STORE = { "Cache-Control": "no-store" };

function signedOut() {
  return NextResponse.json(
    { authenticated: false, message: "No active session in web app" },
    { status: 200, headers: NO_STORE }
  );
}

export async function GET() {
  const db = await createSupabaseServerClient();

  // getUser() verifies the cookie's JWT with Supabase; getSession() alone
  // trusts the cookie. Read the tokens only after verification succeeds.
  const { data: userData, error: userError } = await db.auth.getUser();
  if (userError || !userData.user) {
    return signedOut();
  }
  const { data: sessionData } = await db.auth.getSession();
  const session = sessionData.session;
  if (!session || session.user?.id !== userData.user.id) {
    return signedOut();
  }

  const { workspace, shopProfiles } = await getActiveContext(db);
  const cookieId = (await cookies()).get(ACTIVE_SHOP_COOKIE)?.value;
  const activeShop =
    shopProfiles.find((s) => s.id === cookieId) || shopProfiles[0];

  return NextResponse.json(
    {
      authenticated: true,
      accessToken: session.access_token,
      refreshToken: session.refresh_token,
      expiresAt: session.expires_at,
      user: {
        id: userData.user.id,
        email: userData.user.email,
      },
      workspace: {
        id: workspace.id,
        name: workspace.name,
      },
      shopProfiles: shopProfiles.map((s) => ({
        id: s.id,
        shop_name: s.shop_name,
        next_item_number: s.next_item_number,
      })),
      activeShop: activeShop
        ? {
            id: activeShop.id,
            shop_name: activeShop.shop_name,
            next_item_number: activeShop.next_item_number,
          }
        : null,
    },
    { headers: NO_STORE }
  );
}
