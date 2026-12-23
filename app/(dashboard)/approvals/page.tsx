import { ApprovalsDashboard } from '@/components/approvals/approvals-dashboard';
import { managementDashboardReturn } from '@/lib/dashboard/management-view';
import { OperationsCases } from '@/components/approvals/operations-cases';
import Link from 'next/link';

export default async function ApprovalsPage({searchParams}: {searchParams: Promise<{branch?:string;area?:string;request?:string;view?:string;return_to?:string;case?:string;kind?:string;ref?:string}>}) {
 const {branch,area,request,view,return_to,case:caseId,kind,ref}=await searchParams;
 if (caseId||view==='cases') return <OperationsCases key={caseId??'list'} caseId={caseId} branch={branch}
  initialKind={kind==='CASH'||kind==='STOCK'?kind:'QR'} initialRef={ref}/>;
 return <><div className="flex justify-end px-4 pt-3"><Link className="inline-flex min-h-10 items-center rounded-md border px-3 text-sm font-semibold" href="/approvals?view=cases">Kes perbezaan</Link></div>
  <ApprovalsDashboard branch={branch} area={area} requestId={request} initialView={view} returnTo={managementDashboardReturn(return_to)} /></>;
}
