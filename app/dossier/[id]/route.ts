import { dossierRedirect } from "@/lib/features/app-links";
export const dynamic = "force-dynamic";
export const GET = async (_request: Request, { params }: { params: Promise<{ id: string }> }) => dossierRedirect((await params).id);
