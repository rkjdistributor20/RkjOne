import { ApprovalsDashboard } from '@/components/approvals/approvals-dashboard';
import { managementDashboardReturn } from '@/lib/dashboard/management-view';

export default async function ApprovalsPage({searchParams}: {searchParams: Promise<{branch?:string;request?:string;return_to?:string}>}) {
 const {branch,request,return_to}=await searchParams;
 return <ApprovalsDashboard branch={branch} requestId={request} returnTo={managementDashboardReturn(return_to)} />;
}
