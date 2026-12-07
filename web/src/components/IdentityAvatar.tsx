import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { avatarColour, initials } from '@/lib/avatar'

export function IdentityAvatar({ address, size = 'default' }: { address: string; size?: 'default' | 'sm' | 'lg' }) {
  return (
    <Avatar size={size} className="after:hidden">
      <AvatarFallback className="font-medium text-avatar-foreground" style={{ background: avatarColour(address) }}>
        {initials(address)}
      </AvatarFallback>
    </Avatar>
  )
}
