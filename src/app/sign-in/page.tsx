import { safeNextPath } from "@/lib/safe-next-path";
import { getPostSignInPath } from "@/services/user-profile-service";
import SignInClient from "./sign-in-client";

export default function SignInPage({
  searchParams,
}: {
  searchParams?: { error?: string | string[]; next?: string | string[] };
}) {
  const initialError =
    typeof searchParams?.error === "string" ? searchParams.error : undefined;
  const nextPath = safeNextPath(
    typeof searchParams?.next === "string" ? searchParams.next : null
  );
  const postSignInPath = nextPath ?? getPostSignInPath();

  return (
    <SignInClient
      initialError={initialError}
      postSignInPath={postSignInPath}
      nextPath={nextPath}
    />
  );
}
