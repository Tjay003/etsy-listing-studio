import { getPostSignInPath } from "@/services/user-profile-service";
import SignInClient from "./sign-in-client";

export default function SignInPage({
  searchParams,
}: {
  searchParams?: { error?: string | string[] };
}) {
  const initialError =
    typeof searchParams?.error === "string" ? searchParams.error : undefined;
  const postSignInPath = getPostSignInPath();

  return (
    <SignInClient
      initialError={initialError}
      postSignInPath={postSignInPath}
    />
  );
}
