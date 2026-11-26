// Only server entry points should promote a JSON save. Read-only tools also
// import the league singleton and must be able to inspect a save in place.
process.env.YFFM_AUTO_SHARD ??= "1";
