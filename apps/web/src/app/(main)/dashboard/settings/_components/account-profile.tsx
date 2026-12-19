"use client";

import { Mail, UserCircle } from "lucide-react";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { useAuthUser } from "@/hooks/use-auth-user";
import { getInitials } from "@/lib/utils";

export function AccountProfile() {
  const { user, isLoading } = useAuthUser();

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm">
          <UserCircle className="size-4 text-muted-foreground" />
          Account Profile
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading ? (
          <p className="text-muted-foreground text-sm">Loading account…</p>
        ) : !user ? (
          <p className="text-muted-foreground text-sm">No signed-in account found.</p>
        ) : (
          <>
            <div className="flex items-center gap-4">
              <Avatar className="size-16">
                <AvatarImage src={user.avatar || undefined} alt={user.name} />
                <AvatarFallback className="text-2xl font-semibold">{getInitials(user.name)}</AvatarFallback>
              </Avatar>
              <div className="min-w-0">
                <div className="truncate font-medium text-lg">{user.name}</div>
                <div className="text-muted-foreground text-sm">Signed-in account</div>
              </div>
            </div>

            <Separator />

            <div className="space-y-2">
              <div className="flex items-center gap-2 text-sm">
                <Mail className="size-4 text-muted-foreground" />
                <span className="truncate">{user.email}</span>
              </div>
            </div>

            <p className="text-muted-foreground text-xs">
              Your name, email, and avatar come from your Supabase account.
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
