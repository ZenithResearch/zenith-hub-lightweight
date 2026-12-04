import {postCaseReview} from '@/lib/cases/review-http';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export const POST=(request:Request)=>postCaseReview(request,'initialRelease');
