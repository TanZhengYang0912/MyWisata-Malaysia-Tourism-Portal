import type {SupabaseClient} from '@supabase/supabase-js';
import {describe,expect,it,vi} from 'vitest';
vi.mock('next/headers',()=>({cookies:vi.fn()}));
import {addTripItem,clearTripItems,createTrip,deleteTrip,deleteTripItem,reorderTripItems,replaceTripItem,updateTripItem,updateTripItemLocation,writeTrip} from '../trips';

// Schedule/ownership/atomicity assertions execute the real migration in
// scripts/lib/trip-mutations-db.test.mjs; these cover the application boundary.
describe('Trip transaction boundary',()=>{
  it('passes opaque microsecond versions, parent identity and only intended fields',async()=>{
    const rpc=vi.fn(async()=>({data:{value:{id:'stop'},version:'2026-10-25T00:00:00.000002+00:00'},error:null}));
    const db={rpc} as unknown as SupabaseClient;
    const version='2026-10-25T00:00:00.000001+00:00';
    const result=await updateTripItem('stop',{scheduled_date:'2026-10-25',scheduled_time:'10:00'},db,'trip',version);
    expect(result.version).toBe('2026-10-25T00:00:00.000002+00:00');
    expect(rpc).toHaveBeenLastCalledWith('mutate_customer_trip',{p_trip_id:'trip',p_expected_version:version,p_operation:'schedule',p_input:{item_id:'stop',scheduled_date:'2026-10-25',scheduled_time:'10:00'}});
    await reorderTripItems('trip',['b','a'],db,version);
    expect(rpc).toHaveBeenLastCalledWith('mutate_customer_trip',expect.objectContaining({p_operation:'reorder',p_input:{ids:['b','a']}}));
  });
  it('routes every formal write through the same transaction',async()=>{
    const rpc=vi.fn(async()=>({data:{value:null,version:'v2'},error:null}));
    const db={rpc} as unknown as SupabaseClient;
    await createTrip({name:'Saved'},db);
    await addTripItem({trip_id:'trip',source:'location',lat:3,lng:101,label:'Origin'},db,'v');
    await updateTripItemLocation('stop',{label:'Origin',lat:3,lng:101},db,'trip','v');
    await replaceTripItem('stop',{experience_id:'product'},db,'trip','v');
    await deleteTripItem('stop',db,'trip','v');await clearTripItems('trip',db,'v');await deleteTrip('trip',db,'v');
    expect(rpc.mock.calls.map(call=>(call as unknown as [string,{p_operation:string}])[1].p_operation)).toEqual(['create','add','location','replace','remove','clear','delete']);
  });
  it('classifies stale writes safely without leaking database details',async()=>{
    const db={rpc:async()=>({data:null,error:{message:'trip_changed private values'}})} as unknown as SupabaseClient;
    await expect(writeTrip(db,'trip','v','clear')).rejects.toMatchObject({code:'TRIP_CHANGED',message:'Trip mutation rejected'});
  });
});

describe('legacy Trip recovery is explicit',()=>{
  it('reads only the current account legacy candidates and never writes during reads',async()=>{
    const {legacyCustomerTrips}=await import('../trips');
    const headers=await import('next/headers');
    vi.mocked(headers.cookies).mockResolvedValue({get:(name:string)=>({value:JSON.stringify(name==='MOCK_TRIPS' ? [{id:'old',user_id:'owner',name:'Saved'},{id:'other',user_id:'someone-else',name:'Foreign'},{id:'mock-trip-seed',user_id:'owner',name:'Sample'}] : [])})} as never);
    expect((await legacyCustomerTrips('owner')).map(row=>row.legacyId)).toEqual(['old']);
  });
});

// Safe failure categories must never expose the server's raw diagnostic text.
describe('Trip failure recovery categories',()=>{
  it.each([
    ['trip_invalid','P0001','TRIP_INVALID'],
    ['trip_activity_already_added','P0001','TRIP_INVALID'],
    ['trip_schedule_unavailable','P0001','TRIP_NOT_AVAILABLE'],
    ['authentication_required','P0001','TRIP_ACCESS_DENIED'],
    ['private database diagnostic','XX000','TRIP_UNAVAILABLE'],
    ['transport response lost','','TRIP_RESULT_UNKNOWN'],
  ])('classifies %s safely',async(message,code,expected)=>{
    const db={rpc:vi.fn(async()=>({data:null,error:{message,code}}))} as unknown as SupabaseClient;
    await expect(writeTrip(db,'trip','version','schedule')).rejects.toMatchObject({code:expected,message:'Trip mutation rejected'});
  });
});

describe('getTripCount',()=>{
  it('queries an exact head count scoped to the authenticated owner',async()=>{
    const {getTripCount}=await import('../trips');
    const eq=vi.fn(async()=>({count:4,error:null}));
    const select=vi.fn(()=>({eq}));
    const from=vi.fn(()=>({select}));
    const db={
      auth:{getUser:vi.fn(async()=>({data:{user:{id:'owner-1'}},error:null}))},
      from,
    } as unknown as SupabaseClient;

    await expect(getTripCount(db)).resolves.toBe(4);
    expect(from).toHaveBeenCalledWith('trips');
    expect(select).toHaveBeenCalledWith('id',{count:'exact',head:true});
    expect(eq).toHaveBeenCalledWith('user_id','owner-1');
  });

  it('rejects unauthenticated callers before querying trips',async()=>{
    const {getTripCount}=await import('../trips');
    const from=vi.fn();
    const db={
      auth:{getUser:vi.fn(async()=>({data:{user:null},error:null}))},
      from,
    } as unknown as SupabaseClient;

    await expect(getTripCount(db)).rejects.toThrow('Authentication required');
    expect(from).not.toHaveBeenCalled();
  });
});

describe('getTripHubPage',()=>{
  it('uses one authenticated bounded RPC and returns its exact page receipt',async()=>{
    const {getTripHubPage}=await import('../trips');
    const page={items:[{id:'trip-1',user_id:'owner-1',name:'Trip 1',start_date:null,end_date:null,created_at:'2026-01-01T00:00:00Z',updated_at:'2026-01-01T00:00:00Z'}],total:11,page:2,pageSize:10,totalPages:2,defaultTripNameSequence:4};
    const rpc=vi.fn(async(_name:string,_args:Record<string,unknown>)=>({data:page,error:null}));
    const db={
      rpc,
      from:vi.fn(),
    } as unknown as SupabaseClient;

    await expect(getTripHubPage(db,{
      page:2,query:'Penang',status:'upcoming',from:'2026-09-01',to:'2026-09-30',sort:'oldest',
    })).resolves.toEqual(page);
    expect(rpc).toHaveBeenCalledWith('get_customer_trip_hub_page',expect.objectContaining({
      p_page:2,p_query:'Penang',p_status:'upcoming',p_from:'2026-09-01',p_to:'2026-09-30',p_sort:'oldest',
    }));
    expect(rpc.mock.calls[0][1]).toMatchObject({p_today:expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/)});
    expect(db.from).not.toHaveBeenCalled();
  });

  it('relies on the owner-checked RPC to reject unauthenticated reads',async()=>{
    const {getTripHubPage}=await import('../trips');
    const rpc=vi.fn(async()=>({data:null,error:{message:'authentication_required'}}));
    const db={rpc} as unknown as SupabaseClient;

    await expect(getTripHubPage(db,{page:1,query:'',status:'all',from:'',to:'',sort:'newest'})).rejects.toThrow('authentication_required');
    expect(rpc).toHaveBeenCalledOnce();
  });
});
