import { resendConfirmationRoute } from "@/lib/features/auth/resend-confirmation";

export const dynamic = "force-dynamic";
export const POST = (request: Request) => resendConfirmationRoute(request);
