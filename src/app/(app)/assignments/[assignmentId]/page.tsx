import { AssignmentRoute } from "./assignment-route";

/* The page is the same file for everyone: what is in it is read in the browser, once the account is here. */
export const dynamic = "force-static";

/** Made the first time each address is asked for, then kept until the next release. */
export const generateStaticParams = () => [];

/** One assignment: its instructions, and who has handed in (docs/workspace/11). ?handIn=<id> opens one hand-in. */
export default async function AssignmentRoutePage({ params }: { params: Promise<{ assignmentId: string }> }) {
  const { assignmentId } = await params;
  return <AssignmentRoute assignmentId={assignmentId} />;
}
