export interface ApprovalRequest {
 id: string;
 entity_type: string;
 entity_id: string;
 title: string;
 description: string | null;
 status: string;
 created_at: string;
 updated_at?: string;
 assigned_to?: string | null;
 assignee?: {full_name:string} | null;
 mine?: boolean;
 canReply?: boolean;
 branch_id?: string | null;
 review?: ApprovalReviewEvent[];
 evidence?: {label:string;expected:number;actual:number;unit:string}[];
 branch: { branch_name: string;region?:{name:string}|null } | null;
 requester: { full_name: string; email: string } | null;
}

export type ApprovalReviewAction = 'REVIEW' | 'REQUEST_INFO' | 'REPLY' | 'ESCALATE';
export type ApprovalReviewEvent = {
 id:string;
 action:ApprovalReviewAction;
 note:string;
 created_at:string;
 actor_name:string;
 recipient_name:string|null;
};
