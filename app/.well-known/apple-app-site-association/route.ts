import { env } from "node:process";
import { appleAssociation, associationResponse } from "@/lib/features/app-links";
export const dynamic = "force-dynamic";
export const GET = () => associationResponse(appleAssociation(env));
