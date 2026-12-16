import { createFileRoute, redirect } from '@tanstack/react-router'
import { z } from 'zod'
import { SignIn } from '@/features/auth/sign-in'
import { useAuthStore } from '@/stores/auth-store'

const searchSchema = z.object({
  redirect: z.string().optional(),
})

export const Route = createFileRoute('/(auth)/sign-in')({
  validateSearch: (search) => searchSchema.parse(search),
  beforeLoad: async () => {
    // an already signed-in browser goes straight in; the server decides, not the client
    const session = await useAuthStore.getState().ensure()
    if (session) throw redirect({ to: '/' })
  },
  component: SignIn,
})
