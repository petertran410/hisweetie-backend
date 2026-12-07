import {
  Injectable,
  ExecutionContext,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  canActivate(context: ExecutionContext) {
    return super.canActivate(context);
  }

  // err: lỗi từ JwtStrategy.validate (UnauthorizedException 'User not found' -> 401; lỗi DB -> giữ 500).
  // !user: thiếu / sai chữ ký / hết hạn token (passport-jwt báo qua info) -> 401,
  // để CMS (utils/API.js) tự renew token rồi mới về /login thay vì báo "Internal server error".
  handleRequest(err: any, user: any, info?: { message?: string }) {
    if (err) throw err;
    if (!user) {
      throw new UnauthorizedException(info?.message || 'Authentication failed');
    }
    return user;
  }
}
