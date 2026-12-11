// Owns: the order people are listed in, by display name. Not here: the user table (src/db/auth-schema.gen.ts).

import { asc, sql } from "drizzle-orm";
import { user } from "#/db/auth-schema.gen";

// The Alpine Postgres image can't sort text by language, so "dana" lands after "Siswa" and
// "Đặng" after every plain letter. ICU's root collation sorts them the way people read them.
// Username breaks ties, so two students with one name keep a steady order.
export const byName = [asc(sql`${user.name} collate "und-x-icu"`), asc(user.username)] as const;
