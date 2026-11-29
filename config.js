// Fill these in once. Then every crew phone uses the same data.
window.HALO_CONFIG = {
  SUPABASE_URL: "https://keiereexqlqwvngxegoc.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_5Gl6YBdoQ2BE0Km2wDOseA_KA08Rvsc",
  GEMINI_KEY: "", // kept in the database (row _config/ai), not in this public file
  GEMINI_MODEL: "gemini-3.5-flash",
  ADMIN_HASH: "281edb202f07d8c365da01d863a17f95218ceb9c5ab0698c1ab9f8e35b22249b", // SHA-256 of the manager code (the code itself is not stored here)
  CREW_CODE: "halo" // crew types this once on each phone
};
