import { Redirect } from "expo-router";

import { Loading } from "@/src/components/ui";
import { useAuth } from "@/src/auth";

export default function Index() {
  const { user, loading } = useAuth();
  if (loading) return <Loading />;
  return <Redirect href={user ? "/(tabs)/home" : "/auth"} />;
}
