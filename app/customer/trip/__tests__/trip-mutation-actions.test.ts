import {beforeEach,describe,expect,it,vi} from "vitest";
const mocks=vi.hoisted(()=>({
  createClient:vi.fn(),
  createTrip:vi.fn(),
  deleteTrip:vi.fn(),
  getTripById:vi.fn(),
  getTripItems:vi.fn(),
  getTripNameSequence:vi.fn(),
  addTripItem:vi.fn(),
  addTripItemsBatch:vi.fn(),
  deleteTripItem:vi.fn(),
  reorderTripItems:vi.fn(),
  update:vi.fn(),
  updateLocation:vi.fn(),
  clearTripItems:vi.fn(),
  replaceTripItem:vi.fn(),
  updateDates:vi.fn(),
  revalidate:vi.fn(),
  redirect:vi.fn(),
}));
vi.mock("@/lib/supabase/server",()=>({createClient:mocks.createClient}));
vi.mock("@/backend/domains/trips",()=>({
  createTrip:mocks.createTrip,
  deleteTrip:mocks.deleteTrip,
  getTripById:mocks.getTripById,
  getTripItems:mocks.getTripItems,
  getTripNameSequence:mocks.getTripNameSequence,
  addTripItem:mocks.addTripItem,
  addTripItemsBatch:mocks.addTripItemsBatch,
  deleteTripItem:mocks.deleteTripItem,
  reorderTripItems:mocks.reorderTripItems,
  updateTripItem:mocks.update,
  updateTripItemLocation:mocks.updateLocation,
  clearTripItems:mocks.clearTripItems,
  replaceTripItem:mocks.replaceTripItem,
  updateTripDates:mocks.updateDates,
}));
vi.mock("@/backend/domains/catalogue",()=>({searchTripActivities:vi.fn()}));
vi.mock("@/lib/cache/catalogue-cache",()=>({getCachedDiscoveryActivityData:vi.fn(async()=>({activities:[],outlets:[]}))}));
vi.mock("next/cache",()=>({revalidatePath:mocks.revalidate}));
vi.mock("next/navigation",()=>({redirect:mocks.redirect}));
const {
  addTripItemAction,
  addTripItemsBatchAction,
  clearTripItemsAction,
  createTripAction,
  deleteTripAction,
  deleteTripItemAction,
  getTripItemsStateAction,
  reorderTripItemsAction,
  replaceTripItemAction,
  updateTripDatesAction,
  updateTripItemLocationAction,
  updateTripItemScheduleAction,
}=await import("../actions");
beforeEach(()=>{
  vi.resetAllMocks();
  mocks.createClient.mockResolvedValue({owned:true});
});
describe("Trip mutation transport",()=>{
 it("returns a safe validation failure rather than throwing into the framework",async()=>{
  mocks.update.mockRejectedValue(Object.assign(new Error("Trip times must follow itinerary order"), {code:"TRIP_INVALID"}));
  await expect(updateTripItemScheduleAction("trip","item",{scheduled_date:"2026-10-22",scheduled_time:"09:00"},"version")).resolves.toEqual({ok:false,code:"TRIP_INVALID"});
  expect(mocks.revalidate).not.toHaveBeenCalled();
 });
 it("returns the canonical row and revalidates only after success",async()=>{
  const row={id:"stored",scheduled_time:"11:00:00"};mocks.update.mockResolvedValue({value:row,version:"next"});
  expect(await updateTripItemScheduleAction("trip","item",{scheduled_date:"2026-10-22",scheduled_time:"11:00"},"version")).toEqual({ok:true,value:row,version:"next"});
  expect(mocks.revalidate).toHaveBeenCalledWith("/customer/trip/trip");
 });
 it("keeps a committed mutation successful when cache revalidation fails",async()=>{
  const row={id:"stored",scheduled_time:"11:00:00"};mocks.update.mockResolvedValue({value:row,version:"next"});
  mocks.revalidate.mockImplementation(()=>{throw new Error("cache refresh unavailable");});
  expect(await updateTripItemScheduleAction("trip","item",{scheduled_date:"2026-10-22",scheduled_time:"11:00"},"version"))
   .toEqual({ok:true,value:row,version:"next",refreshRequired:true});
 });
});

describe("Trip date editing transport",()=>{
 it("rejects incomplete or reversed ranges before a database write",async()=>{
  expect(await updateTripDatesAction("trip",{start_date:"2026-11-20",end_date:"2026-11-19"},"version")).toEqual({ok:false,code:"TRIP_INVALID"});
  expect(await updateTripDatesAction("trip",{start_date:"",end_date:"2026-11-20"},"version")).toEqual({ok:false,code:"TRIP_INVALID"});
  expect(mocks.updateDates).not.toHaveBeenCalled();
 });

 it("returns the saved trip and revalidates both the planner and Trip Hub",async()=>{
  const trip={id:"trip",name:"Penang",start_date:"2026-11-20",end_date:"2026-11-22",updated_at:"next"};
  mocks.updateDates.mockResolvedValue({value:trip,version:"next"});

  expect(await updateTripDatesAction("trip",{start_date:"2026-11-20",end_date:"2026-11-22"},"current")).toEqual({ok:true,value:trip,version:"next"});
  expect(mocks.updateDates).toHaveBeenCalledWith("trip",{start_date:"2026-11-20",end_date:"2026-11-22"},{owned:true},"current");
  expect(mocks.revalidate.mock.calls).toEqual([["/customer/trip/trip"],["/customer/trip"]]);
 });

 it("preserves a safe version-conflict result",async()=>{
  mocks.updateDates.mockRejectedValue(Object.assign(new Error("Trip date update rejected"),{code:"TRIP_CHANGED"}));

  await expect(updateTripDatesAction("trip",{start_date:"2026-11-20",end_date:"2026-11-22"},"stale")).resolves.toEqual({ok:false,code:"TRIP_CHANGED"});
  expect(mocks.revalidate).not.toHaveBeenCalled();
 });
});

describe("Server Action input validation",()=>{
 it("rejects malformed mutation inputs without touching the database",async()=>{
  await expect(addTripItemAction(null as never,"v1")).resolves.toEqual({ok:false,code:"TRIP_INVALID"});
  await expect(addTripItemAction({trip_id:"",source:"location",lat:3,lng:101,label:"Origin"},"v1")).resolves.toEqual({ok:false,code:"TRIP_INVALID"});
  await expect(addTripItemAction({trip_id:"trip",source:"vendor",lat:3,lng:101,label:"Place"},"v1")).resolves.toEqual({ok:false,code:"TRIP_INVALID"});
  await expect(updateTripItemScheduleAction("","i",{} as never,"v1")).resolves.toEqual({ok:false,code:"TRIP_INVALID"});
  await expect(updateTripItemScheduleAction("trip","i",{scheduled_date:"2026-99-99",scheduled_time:"10:00"},"v1")).resolves.toEqual({ok:false,code:"TRIP_INVALID"});
  await expect(updateTripItemLocationAction("trip","i",{label:"",lat:95,lng:101},"v1")).resolves.toEqual({ok:false,code:"TRIP_INVALID"});
  await expect(replaceTripItemAction("trip","i",{} as never,"v1")).resolves.toEqual({ok:false,code:"TRIP_INVALID"});
  await expect(reorderTripItemsAction("trip",[""],"v1")).resolves.toEqual({ok:false,code:"TRIP_INVALID"});
  await expect(deleteTripItemAction("trip","","v1")).resolves.toEqual({ok:false,code:"TRIP_INVALID"});
  await expect(clearTripItemsAction("","v1")).resolves.toEqual({ok:false,code:"TRIP_INVALID"});
  await expect(deleteTripAction("","v1")).resolves.toEqual({ok:false,code:"TRIP_INVALID"});
  await expect(addTripItemsBatchAction({
   trip_id:"trip",
   selections:[{product_id:"11111111-1111-4111-8111-111111111111",outlet_id:"22222222-2222-4222-8222-222222222222"}],
   scheduled_date:"2026-10-22",
   order:["product:11111111-1111-4111-8111-111111111111"],
  },"")).resolves.toEqual({ok:false,code:"TRIP_INVALID"});
  await expect(getTripItemsStateAction("")).resolves.toEqual({ok:false});

  expect(mocks.createClient).not.toHaveBeenCalled();
  expect(mocks.addTripItem).not.toHaveBeenCalled();
  expect(mocks.update).not.toHaveBeenCalled();
  expect(mocks.updateLocation).not.toHaveBeenCalled();
  expect(mocks.replaceTripItem).not.toHaveBeenCalled();
  expect(mocks.reorderTripItems).not.toHaveBeenCalled();
  expect(mocks.deleteTripItem).not.toHaveBeenCalled();
  expect(mocks.clearTripItems).not.toHaveBeenCalled();
  expect(mocks.deleteTrip).not.toHaveBeenCalled();
  expect(mocks.addTripItemsBatch).not.toHaveBeenCalled();
  expect(mocks.getTripById).not.toHaveBeenCalled();
 });

 it("redirects safely on invalid createTripAction dates instead of throwing RangeError",async()=>{
  const formData=new FormData();
  formData.set("name","Penang");
  formData.set("start_date","2026-11-20");
  formData.set("end_date","2026-11-19");

  await createTripAction(formData);

  expect(mocks.redirect).toHaveBeenCalledWith("/customer/trip?error=invalid_trip");
  expect(mocks.createTrip).not.toHaveBeenCalled();
 });

 it("re-throws NEXT_REDIRECT from createTripAction untouched",async()=>{
  const formData=new FormData();
  formData.set("name","Penang");
  formData.set("start_date","2026-11-20");
  formData.set("end_date","2026-11-22");
  mocks.createTrip.mockResolvedValue({id:"trip-123"});
  const redirectError=Object.assign(new Error("NEXT_REDIRECT"),{digest:"NEXT_REDIRECT;replace;/customer/trip/trip-123;307;"});
  mocks.redirect.mockImplementation(()=>{throw redirectError;});

  await expect(createTripAction(formData)).rejects.toBe(redirectError);
  expect(mocks.redirect).toHaveBeenCalledWith("/customer/trip/trip-123");
 });
});
