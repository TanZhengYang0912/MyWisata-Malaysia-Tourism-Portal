import { z } from 'zod';
import { requireStaffPermission } from '@/lib/staff-permissions/server';
import { apiFail, apiOk, databaseUuidSchema } from '@/lib/validation/schemas';
import { processQueuedEventRefunds } from '@/lib/refunds/process-queued-event-refunds';
import { createServiceClient } from '@/lib/supabase/service';

const schema=z.object({listingId:databaseUuidSchema,pickupDate:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
 reason:z.string().trim().min(5).max(500),version:z.string().length(32).optional()}).strict();
export async function POST(request:Request){
 const auth=await requireStaffPermission('admin.promotion_campaign.manage');
 if(auth.response)return auth.response;
 const parsed=schema.safeParse(await request.json().catch(()=>null));
 if(!parsed.success)return apiFail('VALIDATION_FAILED','Select an event listing, date and reason',422);
 const {data,error}=await auth.db.rpc('resolve_event_shortage',{p_listing:parsed.data.listingId,p_date:parsed.data.pickupDate,p_reason:parsed.data.reason,p_version:parsed.data.version??null});
 if(error){
  const msg=error.message??'';
  if(msg.includes('forbidden')||msg.includes('not_authorized')||error.code==='42501')return apiFail('FORBIDDEN','You do not have permission to resolve event shortages.',403);
  if(msg.includes('not_found'))return apiFail('NOT_FOUND','Event listing or reservation was not found.',404);
  if(msg.includes('invalid')||msg.includes('required'))return apiFail('VALIDATION_FAILED','Check the event listing, date, and reason and try again.',422);
  if(msg.includes('conflict')||msg.includes('changed')||msg.includes('version')||msg.includes('stale'))return apiFail('SHORTAGE_CONFLICT','The affected reservations changed. Refresh the preview.',409);
  return apiFail('SHORTAGE_SERVICE_UNAVAILABLE','Unable to resolve the event shortage right now. Please try again.',503);
 }
 if(parsed.data.version){
  const sweep=await processQueuedEventRefunds(createServiceClient());
  if(sweep.error)console.error('[event-shortage] queued refund sweep failed',{error:sweep.error});
 }
 return apiOk(data);
}
