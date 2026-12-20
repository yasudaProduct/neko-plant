"use client";

import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import ProfileImageUploadModal from "./ProfileImageUploadModal";
import { UserProfile } from "@/types/user";
import { z } from "zod";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { useToast } from "@/hooks/use-toast";
import { useState } from "react";
import Image from "next/image";
import { updateUser } from "@/actions/user-action";
import {
  ALIAS_ID_PATTERN,
  MAX_ALIAS_ID_LENGTH,
  MAX_USER_BIO_LENGTH,
  MAX_USER_NAME_LENGTH,
} from "@/core/user/limits";
interface UserProfileProps {
  userProfile: UserProfile;
}

// 上限と文言は core の検証（src/core/user/update-profile.ts）と同じにする。
// 予約語とほかの人との重複は、保存したときに core が確かめ、理由をトーストで出す
const userProfileSchema = z.object({
  name: z
    .string()
    .min(1, { message: "ユーザー名は必須です。" })
    .max(MAX_USER_NAME_LENGTH, {
      message: `ユーザー名は${MAX_USER_NAME_LENGTH}文字以内で入力してください。`,
    }),
  aliasId: z
    .string()
    .min(1, { message: "ユーザーIDは必須です。" })
    .max(MAX_ALIAS_ID_LENGTH, {
      message: `ユーザーIDは${MAX_ALIAS_ID_LENGTH}文字以内で入力してください。`,
    })
    .regex(ALIAS_ID_PATTERN, { message: "ユーザーIDは半角英字で入力してください。" }),
  bio: z
    .string()
    .max(MAX_USER_BIO_LENGTH, {
      message: `自己紹介は${MAX_USER_BIO_LENGTH}文字以内で入力してください。`,
    })
    .optional(),
});

export default function AccountPageContent({ userProfile }: UserProfileProps) {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const { success, error } = useToast();
  const form = useForm<z.infer<typeof userProfileSchema>>({
    resolver: zodResolver(userProfileSchema),
    defaultValues: {
      name: userProfile.name,
      aliasId: userProfile.aliasId,
      bio: userProfile.bio ?? "",
    },
  });

  const handleSubmit = async (formData: z.infer<typeof userProfileSchema>) => {
    try {
      setIsSubmitting(true);
      const result = await updateUser(formData.name, formData.aliasId, formData.bio);
      if (!result.success) {
        // 使われているユーザーIDなど、理由をそのまま出す
        error({ title: "更新に失敗しました", description: result.message });
        return;
      }

      success({
        title: "更新しました",
      });
    } catch {
      error({
        title: "更新に失敗しました",
        description:
          "再度試していただくか、サイト管理者にお問い合わせください。",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Card className="p-6 space-y-8">
      <div className="flex flex-col items-center gap-2">
        <Avatar className="w-24 h-24">
          <Image
            src={userProfile.imageSrc ?? "/images/logo.png"}
            alt="プロフィール画像"
            width={96}
            height={96}
            className="rounded-full"
          />
        </Avatar>
        <ProfileImageUploadModal userId={userProfile.aliasId} />
      </div>
      <Form {...form}>
        <form onSubmit={form.handleSubmit(handleSubmit)}>
          <div className="mt-8 space-y-4">
            <div className="space-y-2">
              <FormField
                control={form.control}
                name="name"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>名前</FormLabel>
                    <FormControl>
                      <Input id="username" className="max-w-full" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <div className="space-y-2">
              <FormField
                control={form.control}
                name="aliasId"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>ユーザーID</FormLabel>
                    <FormControl>
                      <Input id="displayName" className="max-w-full" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <div className="space-y-2">
              <FormField
                control={form.control}
                name="bio"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>自己紹介</FormLabel>
                    <FormControl>
                      <Textarea
                        id="bio"
                        className="min-h-[150px] max-w-full"
                        maxLength={MAX_USER_BIO_LENGTH}
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
          </div>

          <div className="flex justify-end mt-4">
            <Button
              type="submit"
              disabled={isSubmitting}
              className="bg-green-600 hover:bg-green-700"
            >
              {isSubmitting ? "保存中..." : "保存"}
            </Button>
          </div>
        </form>
      </Form>
    </Card>
  );
}
