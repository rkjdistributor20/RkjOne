import { FinanceDashboard } from '@/components/finance/finance-dashboard';

export default async function FinancePage({ searchParams }: {
 searchParams: Promise<{ orderId?: string | string[] }>;
}) {
 const { orderId } = await searchParams;
 return <FinanceDashboard recoveryOrder={typeof orderId === 'string' && /^RKJ_[A-F0-9]{32}$/.test(orderId) ? orderId : undefined} />;
}
