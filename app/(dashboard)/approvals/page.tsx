import { ApprovalsDashboard } from '@/components/approvals/approvals-dashboard';
import { managementDashboardReturn } from '@/lib/dashboard/management-view';

export default async function ApprovalsPage({searchParams}: {searchParams: Promise<{branch?:string;area?:string;request?:string;view?:string;return_to?:string}>}) {
 const {branch,area,request,view,return_to}=await searchParams;
 return <ApprovalsDashboard branch={branch} area={area} requestId={request} initialView={view} returnTo={managementDashboardReturn(return_to)} />;
}
