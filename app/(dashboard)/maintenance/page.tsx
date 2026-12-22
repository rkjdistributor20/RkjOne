import { MaintenanceDashboard } from '@/components/maintenance/maintenance-dashboard';

export default async function MaintenancePage({searchParams}: {searchParams: Promise<{branch?:string;report?:string}>}) {
 const {branch,report}=await searchParams;
 return <MaintenanceDashboard key={`${branch}/${report}`} initialBranch={branch} reportId={report} />;
}
