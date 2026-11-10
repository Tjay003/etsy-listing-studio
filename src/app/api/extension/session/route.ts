import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getActiveContext } from "@/services/workspace-service";
import { cookies } from "next/headers";
import { ACTIVE_SHOP_COOKIE } from "@/lib/app-session";

export async function GET() {
  const db = createSupabaseServerClient();
  const { data: sessionData } = await db.auth.getSession();
  const session = sessionData.session;

  if (!session || !session.user) {
    return NextResponse.json(
      {
        authenticated: false,
        message: "No active session in web app",
      },
      {
        status: 200,
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Credentials": "true",
        },
      }
    );
  }

  const { workspace, shopProfiles } = await getActiveContext(db);
  const cookieId = cookies().get(ACTIVE_SHOP_COOKIE)?.value;
  const activeShop =
    shopProfiles.find((s) => s.id === cookieId) || shopProfiles[0];

  return NextResponse.json(
    {
      authenticated: true,
      accessToken: session.access_token,
      refreshToken: session.refresh_token,
      expiresAt: session.expires_at,
      user: {
        id: session.user.id,
        email: session.user.email,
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
    {
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Credentials": "true",
      },
    }
  );
}

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Access-Control-Allow-Credentials": "true",
    },
  });
}
