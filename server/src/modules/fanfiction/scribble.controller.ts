import {
  Body,
  Req,
  Controller,
  Post,
  UseGuards,
  Inject,
  Injectable,
  UnauthorizedException,
  type ExecutionContext,
  type CanActivate,
} from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { IsBoolean, IsUUID, Matches, IsOptional, IsString, MaxLength } from 'class-validator';
import type { ConfigType } from '@nestjs/config';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash, timingSafeEqual } from 'node:crypto';
import { Permission } from '@bookorbit/types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { PermissionService } from '../../common/services/permission.service';
import type { RequestUser } from '../../common/types/request-user';
import { storageConfig } from '../../config/config';
import { UserService } from '../user/user.service';
import { ScribbleService } from './scribble.service';

class CheckDto {
  @IsBoolean() start!: boolean;
}
class ExchangeDto {
  @IsUUID() lease!: string;
  @IsOptional() @Matches(/^[0-9a-f]{32}$/) id?: string;
  @IsOptional() @IsString() @MaxLength(16777216) html?: string;
}

// This device credential is valid only on these two handlers. It never grants a web session.
@Injectable()
export class ScribbleDeviceGuard implements CanActivate {
  constructor(
    @Inject(storageConfig.KEY) private readonly storage: ConfigType<typeof storageConfig>,
    private readonly users: UserService,
    private readonly permissions: PermissionService,
  ) {}
  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest();
    const token = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization ?? '')?.[1];
    if (!token) throw new UnauthorizedException();
    const raw = await readFile(join(this.storage.appDataPath, 'scribble-device.json'), 'utf8').catch(() => null);
    if (!raw) throw new UnauthorizedException();
    const device = JSON.parse(raw);
    if (
      !Number.isSafeInteger(device.userId) ||
      !Number.isSafeInteger(device.libraryId) ||
      !/^[a-f0-9]{64}$/.test(device.digest) ||
      !timingSafeEqual(createHash('sha256').update(token).digest(), Buffer.from(device.digest, 'hex'))
    )
      throw new UnauthorizedException();
    const user = await this.users.findByIdWithPermissions(device.userId);
    if (
      !user?.active ||
      user.isDefaultPassword ||
      user.tokenVersion !== device.tokenVersion ||
      !this.permissions.userHas(user, Permission.ManageLibraries)
    )
      throw new UnauthorizedException();
    req.user = user;
    req.deviceLibrary = device.libraryId;
    return true;
  }
}

@Controller('fanfiction/scribble-device')
@Public()
@UseGuards(ScribbleDeviceGuard)
@RequirePermission(Permission.ManageLibraries)
export class ScribbleController {
  constructor(private readonly service: ScribbleService) {}
  @Post('check')
  check(@CurrentUser() user: RequestUser, @Req() req: { deviceLibrary: number }, @Body() dto: CheckDto) {
    return this.service.poll(user, req.deviceLibrary, dto.start);
  }
  @Post('exchange')
  @RouteConfig({ bodyLimit: 20 * 1024 * 1024 })
  exchange(@CurrentUser() user: RequestUser, @Req() req: { deviceLibrary: number }, @Body() dto: ExchangeDto) {
    return this.service.exchange(user, req.deviceLibrary, dto.lease, dto.id, dto.html);
  }
}
