// A saved destination is not verified owner identity. Private tools stay in signed-in Trade.
export const OWNER_PHONE_READ_NAMES=Object.freeze([]);
export async function openOwnerPhoneBriefing() {
  return {tools:[],call:async()=>({status:'REJECTED',code:'OWNER_SIGN_IN_REQUIRED',message:'Use signed-in Talk to Sophie for private business information.'})};
}
