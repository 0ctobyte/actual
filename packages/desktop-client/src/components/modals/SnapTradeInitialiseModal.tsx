import React, { useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';

import { ButtonWithLoading } from '@actual-app/components/button';
import { Input } from '@actual-app/components/input';
import { Text } from '@actual-app/components/text';
import { View } from '@actual-app/components/view';
import { send } from '@actual-app/core/platform/client/connection';

import { Error as ErrorAlert } from '#components/alerts';
import { Link } from '#components/common/Link';
import {
  Modal,
  ModalButtons,
  ModalCloseButton,
  ModalHeader,
} from '#components/common/Modal';
import { FormField, FormLabel } from '#components/forms';
import type { Modal as ModalType } from '#modals/modalsSlice';
import { getSecretsError } from '#util/error';

type SnapTradeInitialiseModalProps = Extract<
  ModalType,
  { name: 'snaptrade-init' }
>['options'];

export const SnapTradeInitialiseModal = ({
  onSuccess,
}: SnapTradeInitialiseModalProps) => {
  const { t } = useTranslation();
  const [clientId, setClientId] = useState('');
  const [consumerKey, setConsumerKey] = useState('');
  const [isValid, setIsValid] = useState(true);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState(
    t('It is required to provide a Client ID and a Consumer Key.'),
  );

  const onSubmit = async (close: () => void) => {
    if (!clientId || !consumerKey) {
      setIsValid(false);
      return;
    }

    setIsLoading(true);
    let hasError = false;

    const { error, reason } =
      (await send('secret-set', {
        name: 'snaptrade_clientId',
        value: clientId,
      })) || {};

    if (error) {
      setIsValid(false);
      setError(getSecretsError(error, reason));
      hasError = true;
    } else {
      const { error, reason } =
        (await send('secret-set', {
          name: 'snaptrade_consumerKey',
          value: consumerKey,
        })) || {};

      if (error) {
        setIsValid(false);
        setError(getSecretsError(error, reason));
        hasError = true;
      } else {
        onSuccess();
      }
    }
    setIsLoading(false);

    if (!hasError) {
      close();
    }
  };

  return (
    <Modal name="snaptrade-init" containerProps={{ style: { width: 300 } }}>
      {({ state }) => (
        <>
          <ModalHeader
            title={t('Set-up SnapTrade')}
            rightContent={<ModalCloseButton onPress={() => state.close()} />}
          />
          <View style={{ display: 'flex', gap: 10 }}>
            <Text>
              <Trans>
                To sync accounts through SnapTrade (such as Wealthsimple),
                create a personal API key in the{' '}
                <Link
                  variant="external"
                  to="https://dashboard.snaptrade.com/"
                  linkColor="purple"
                >
                  SnapTrade dashboard
                </Link>{' '}
                and connect your accounts there.
              </Trans>
            </Text>

            <FormField>
              <FormLabel title={t('Client ID:')} htmlFor="clientId-field" />
              <Input
                id="clientId-field"
                value={clientId}
                onChangeValue={value => {
                  setClientId(value.trim());
                  setIsValid(true);
                }}
              />
            </FormField>

            <FormField>
              <FormLabel
                title={t('Consumer Key:')}
                htmlFor="consumerKey-field"
              />
              <Input
                id="consumerKey-field"
                type="password"
                value={consumerKey}
                onChangeValue={value => {
                  setConsumerKey(value.trim());
                  setIsValid(true);
                }}
              />
            </FormField>

            {!isValid && <ErrorAlert>{error}</ErrorAlert>}
          </View>

          <ModalButtons>
            <ButtonWithLoading
              variant="primary"
              autoFocus
              isLoading={isLoading}
              onPress={() => {
                void onSubmit(() => state.close());
              }}
            >
              <Trans>Save and continue</Trans>
            </ButtonWithLoading>
          </ModalButtons>
        </>
      )}
    </Modal>
  );
};
