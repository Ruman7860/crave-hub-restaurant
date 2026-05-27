import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Request } from 'express';

@Injectable()
export class InternalAuthGuard implements CanActivate {
  constructor(private readonly configService: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const token = request.headers['x-service-token'] as string;
    const expectedToken = this.configService.get<string>(
      'INTERNAL_SERVICE_TOKEN',
    );

    if (!token || token !== expectedToken) {
      throw new UnauthorizedException('Invalid service token');
    }

    return true;
  }
}
