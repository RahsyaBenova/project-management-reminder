export function emailAuth(url,key,fetcher = fetch) {
  if (!url || !key) throw new Error('SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY are required.');
  const project = new URL(url);
  if (project.protocol !== 'https:') throw new Error('SUPABASE_URL must use HTTPS.');
  const api = new URL('/auth/v1/',project);

  async function post(path,body) {
    const response = await fetcher(new URL(path,api),{
      method:'POST',headers:{apikey:key,'Content-Type':'application/json'},
      body:JSON.stringify(body),signal:AbortSignal.timeout(8000)
    });
    if (!response.ok) return null;
    return response.json();
  }

  function verifiedVisitor(data) {
    const user = data?.user;
    const email = user?.email?.toLowerCase();
    if (!user?.id || !email || !user.email_confirmed_at) return null;
    const fullName = user.user_metadata?.full_name;
    const name = typeof fullName === 'string' && fullName.trim() ? fullName.trim().slice(0,100) : email;
    return {subject:user.id,email,name};
  }

  return {
    requestCode(email,{challenge,redirectTo}) {
      const query = new URLSearchParams({redirect_to:redirectTo});
      return post('otp?' + query,{email,create_user:true,code_challenge:challenge,code_challenge_method:'s256'});
    },
    async verifyCode(email,token) {
      const visitor = verifiedVisitor(await post('verify',{email,token,type:'email'}));
      return visitor?.email === email ? visitor : null;
    },
    async verifyPassword(email,password) {
      const visitor = verifiedVisitor(await post('token?grant_type=password',{email,password}));
      return visitor?.email === email ? visitor : null;
    },
    async exchangeLink(code,verifier) {
      return verifiedVisitor(await post('token?grant_type=pkce',{auth_code:code,code_verifier:verifier}));
    }
  };
}
