import { env } from "node:process";
import { androidAssociation, associationResponse } from "@/lib/features/app-links";
export const dynamic = "force-dynamic";
export const GET = () => associationResponse(androidAssociation(env));
