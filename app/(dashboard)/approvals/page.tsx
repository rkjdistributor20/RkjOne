import { ApprovalsDashboard } from '@/components/approvals/approvals-dashboard';

export default async function ApprovalsPage({searchParams}: {searchParams: Promise<{branch?:string;request?:string}>}) {
 const {branch,request}=await searchParams;
 return <ApprovalsDashboard branch={branch} requestId={request} />;
}
